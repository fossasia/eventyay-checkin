import { decryptJson, deriveSnapshotKey, encryptJson } from '@/offline/snapshotCrypto'
import {
  clearSnapshotMemory,
  deleteEncryptedSnapshot,
  ensureDeviceSalt,
  loadEncryptedSnapshot,
  saveEncryptedSnapshot
} from '@/offline/snapshotStore'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('snapshotStore storage fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    clearSnapshotMemory()
    localStorage.clear()
  })

  it('retains salt in session memory and round-trips AES-GCM snapshot when localStorage fails', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })

    const salt1 = ensureDeviceSalt()
    const key1 = await deriveSnapshotKey('device-token', salt1)
    const payload = { organizer: 'org', orders: [{ code: 'ORD1' }] }
    const envelope = await encryptJson(payload, key1)
    await saveEncryptedSnapshot('org', 'evt', envelope)

    const loaded = await loadEncryptedSnapshot('org', 'evt')
    expect(loaded).toEqual(envelope)

    const salt2 = ensureDeviceSalt()
    expect(salt2).toBe(salt1)
    const key2 = await deriveSnapshotKey('device-token', salt2)
    await expect(decryptJson(loaded, key2)).resolves.toEqual(payload)
  })

  it('falls back to localStorage when cache.put rejects', async () => {
    const fakeCache = {
      put: vi.fn().mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError')),
      match: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(true)
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    const envelope = { v: 1, iv: 'iv1', data: 'cipher1' }
    await saveEncryptedSnapshot('org', 'evt', envelope)

    clearSnapshotMemory()
    expect(localStorage.getItem('snapshot:org:evt')).toBe(JSON.stringify(envelope))
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(envelope)
  })

  it('prefers newer localStorage fallback over an older CacheStorage entry', async () => {
    const older = { v: 1, iv: 'old', data: 'older-cipher' }
    const newer = { v: 1, iv: 'new', data: 'newer-cipher' }
    let cacheShouldFail = false
    const storedInCache = new Map()

    const fakeCache = {
      put: vi.fn(async (req, res) => {
        if (cacheShouldFail) {
          throw new Error('cache write failed')
        }
        storedInCache.set(req.url, await res.text())
      }),
      match: vi.fn(async (req) => {
        const body = storedInCache.get(req.url)
        return body ? new Response(body) : undefined
      }),
      delete: vi.fn(async (req) => storedInCache.delete(req.url))
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    await saveEncryptedSnapshot('org', 'evt', older)
    cacheShouldFail = true
    await saveEncryptedSnapshot('org', 'evt', newer)

    clearSnapshotMemory()
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(newer)
  })

  it('removes stale localStorage fallback once cache.put succeeds again', async () => {
    const stale = { v: 1, iv: 'stale', data: 'old-fallback' }
    const fresh = { v: 1, iv: 'fresh', data: 'new-cache' }
    let cacheShouldFail = true
    const storedInCache = new Map()

    const fakeCache = {
      put: vi.fn(async (req, res) => {
        if (cacheShouldFail) {
          throw new Error('temporary cache failure')
        }
        storedInCache.set(req.url, await res.text())
      }),
      match: vi.fn(async (req) => {
        const body = storedInCache.get(req.url)
        return body ? new Response(body) : undefined
      }),
      delete: vi.fn(async (req) => storedInCache.delete(req.url))
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    await saveEncryptedSnapshot('org', 'evt', stale)
    expect(localStorage.getItem('snapshot:org:evt')).toBe(JSON.stringify(stale))

    cacheShouldFail = false
    await saveEncryptedSnapshot('org', 'evt', fresh)
    expect(localStorage.getItem('snapshot:org:evt')).toBeNull()

    clearSnapshotMemory()
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(fresh)
  })

  it('tolerates rejecting cache.match and returns null cleanly', async () => {
    const fakeCache = {
      put: vi.fn().mockResolvedValue(undefined),
      match: vi.fn().mockRejectedValue(new Error('IndexedDB backing store error')),
      delete: vi.fn().mockResolvedValue(true)
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toBeNull()
    expect(fakeCache.match).toHaveBeenCalledOnce()
  })

  it('tolerates invalid cached JSON and invalid localStorage JSON', async () => {
    localStorage.setItem('snapshot:org:evt', '{bad-json')
    const fakeCache = {
      put: vi.fn().mockResolvedValue(undefined),
      match: vi.fn().mockResolvedValue(new Response('{also-bad-json')),
      delete: vi.fn().mockResolvedValue(true)
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toBeNull()
    expect(fakeCache.match).toHaveBeenCalledOnce()
  })

  it('tolerates cache.delete errors in deleteEncryptedSnapshot and removes cached snapshot when cache works', async () => {
    localStorage.setItem('snapshot:org:evt', JSON.stringify({ v: 1, iv: 'i', data: 'd' }))
    const storedInCache = new Map([
      [
        'https://offline.eventyay.local/snapshot:org:evt',
        JSON.stringify({ v: 1, iv: 'i', data: 'd' })
      ]
    ])
    const fakeCache = {
      match: vi.fn(async (req) => {
        const body = storedInCache.get(req.url)
        return body ? new Response(body) : undefined
      }),
      delete: vi
        .fn()
        .mockRejectedValueOnce(new Error('cache unavailable'))
        .mockImplementationOnce(async (req) => storedInCache.delete(req.url))
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    await expect(deleteEncryptedSnapshot('org', 'evt')).resolves.toBeUndefined()
    expect(fakeCache.delete).toHaveBeenCalledOnce()
    expect(localStorage.getItem('snapshot:org:evt')).toBeNull()

    await expect(deleteEncryptedSnapshot('org', 'evt')).resolves.toBeUndefined()
    expect(fakeCache.delete).toHaveBeenCalledTimes(2)
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toBeNull()
  })

  it('returns null when no snapshot has been stored', async () => {
    await expect(loadEncryptedSnapshot('missing-org', 'missing-evt')).resolves.toBeNull()
  })

  it('keeps session memorySalt stable even if localStorage later exposes a different salt', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })

    const sessionSalt = ensureDeviceSalt()
    getSpy.mockRestore()
    setSpy.mockRestore()
    localStorage.setItem('eventyay-offline-salt', 'different-old-salt')

    expect(ensureDeviceSalt()).toBe(sessionSalt)
  })

  it('serializes overlapping saves and avoids letting an older save remove a newer fallback', async () => {
    const firstEnvelope = { v: 1, iv: 'iv1', data: 'older' }
    const secondEnvelope = { v: 1, iv: 'iv2', data: 'newer' }
    let releaseFirstPut
    const firstPutStarted = new Promise((res) => {
      releaseFirstPut = res
    })
    let putCount = 0
    const storedInCache = new Map()

    const fakeCache = {
      put: vi.fn(async (req, res) => {
        putCount += 1
        if (putCount === 1) {
          await firstPutStarted
          storedInCache.set(req.url, await res.text())
          return
        }
        throw new Error('transient cache write failure')
      }),
      match: vi.fn(async (req) => {
        const body = storedInCache.get(req.url)
        return body ? new Response(body) : undefined
      })
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    const saveA = saveEncryptedSnapshot('org', 'evt', firstEnvelope)
    const saveB = saveEncryptedSnapshot('org', 'evt', secondEnvelope)
    releaseFirstPut()
    await Promise.all([saveA, saveB])

    clearSnapshotMemory()
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(secondEnvelope)
  })

  it('falls back to CacheStorage when localStorage holds a malformed or non-authoritative envelope', async () => {
    const cachedEnvelope = { v: 1, iv: 'cached-iv', data: 'cached-data' }
    const legacyEnvelope = { v: 1, iv: 'legacy-iv', data: 'legacy-data' }
    const storedInCache = new Map([
      ['https://offline.eventyay.local/snapshot:org:evt', JSON.stringify(cachedEnvelope)]
    ])
    const fakeCache = {
      match: vi.fn(async (req) => {
        const body = storedInCache.get(req.url)
        return body ? new Response(body) : undefined
      })
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    // Non-authoritative legacy localStorage entry does not shadow newer CacheStorage snapshot.
    localStorage.setItem('snapshot:org:evt', JSON.stringify(legacyEnvelope))
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(cachedEnvelope)

    // Unusable authoritative fallback ({}) also falls through to CacheStorage.
    clearSnapshotMemory()
    localStorage.setItem('snapshot:org:evt', JSON.stringify({}))
    localStorage.setItem('fallback:snapshot:org:evt', '1')
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toEqual(cachedEnvelope)
  })

  it('prevents a pending save from resurrecting a deleted snapshot', async () => {
    let rejectPut
    let markPutStarted
    const putStarted = new Promise((res) => {
      markPutStarted = res
    })
    const fakeCache = {
      put: vi.fn(() => {
        markPutStarted()
        return new Promise((_, rej) => {
          rejectPut = rej
        })
      }),
      delete: vi.fn().mockResolvedValue(true)
    }
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(fakeCache),
      delete: vi.fn().mockResolvedValue(true)
    })

    const saveOp = saveEncryptedSnapshot('org', 'evt', { v: 1, iv: 'iv', data: 'cipher' })
    await putStarted
    const deleteOp = deleteEncryptedSnapshot('org', 'evt')
    rejectPut(new Error('cache write failed'))
    await Promise.all([saveOp, deleteOp])

    expect(localStorage.getItem('snapshot:org:evt')).toBeNull()
    await expect(loadEncryptedSnapshot('org', 'evt')).resolves.toBeNull()
  })
})
