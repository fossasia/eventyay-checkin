import { createDeviceSalt } from '@/offline/snapshotCrypto'

const CACHE_NAME = 'eventyay-offline-snapshots-v1'
const SALT_KEY = 'eventyay-offline-salt'
const FALLBACK_META_PREFIX = 'fallback:'
const memoryBlobs = new Map()
const keyQueues = new Map()
const keyGenerations = new Map()
let memorySalt = null
let wipeGeneration = 0

function snapshotKey(organizer, eventSlug) {
  return `snapshot:${organizer}:${eventSlug}`
}

function fallbackMetaKey(key) {
  return `${FALLBACK_META_PREFIX}${key}`
}

function cacheRequestForKey(key) {
  return new Request(`https://offline.eventyay.local/${key}`)
}

function isUsableEnvelope(envelope) {
  return Boolean(envelope && typeof envelope === 'object' && envelope.iv && envelope.data)
}

function getKeyGeneration(key) {
  return keyGenerations.get(key) || 0
}

function bumpKeyGeneration(key) {
  const next = getKeyGeneration(key) + 1
  keyGenerations.set(key, next)
  return next
}

function runSerializedForKey(key, task) {
  const prior = keyQueues.get(key) || Promise.resolve()
  const next = prior.catch(() => {}).then(task)
  const tracked = next.finally(() => {
    if (keyQueues.get(key) === tracked) {
      keyQueues.delete(key)
    }
  })
  keyQueues.set(key, tracked)
  return tracked
}

function removeLocalFallback(key) {
  localStorage.removeItem(fallbackMetaKey(key))
  localStorage.removeItem(key)
}

export function ensureDeviceSalt() {
  if (memorySalt) {
    return memorySalt
  }
  try {
    const existing = localStorage.getItem(SALT_KEY)
    if (existing) {
      memorySalt = existing
      return existing
    }
  } catch {
    // fall through
  }
  const salt = createDeviceSalt()
  memorySalt = salt
  try {
    localStorage.setItem(SALT_KEY, salt)
  } catch {
    // Keep salt for this session in memory if storage fails.
  }
  return salt
}

async function openCache() {
  if (typeof caches === 'undefined') {
    return null
  }
  try {
    return await caches.open(CACHE_NAME)
  } catch {
    return null
  }
}

function readLocalFallback(key) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) {
      return null
    }
    const envelope = JSON.parse(raw)
    return isUsableEnvelope(envelope) ? envelope : null
  } catch {
    return null
  }
}

function hasAuthoritativeLocalFallback(key) {
  try {
    return localStorage.getItem(fallbackMetaKey(key)) === '1'
  } catch {
    return false
  }
}

export async function saveEncryptedSnapshot(organizer, eventSlug, envelope) {
  const key = snapshotKey(organizer, eventSlug)
  const serialized = JSON.stringify(envelope)
  const opGen = bumpKeyGeneration(key)
  const startWipe = wipeGeneration
  memoryBlobs.set(key, envelope)

  return runSerializedForKey(key, async () => {
    if (getKeyGeneration(key) !== opGen || wipeGeneration !== startWipe) {
      return
    }
    const cache = await openCache()
    if (getKeyGeneration(key) !== opGen || wipeGeneration !== startWipe) {
      return
    }
    if (cache) {
      try {
        await cache.put(
          cacheRequestForKey(key),
          new Response(serialized, { headers: { 'Content-Type': 'application/json' } })
        )
        if (getKeyGeneration(key) !== opGen || wipeGeneration !== startWipe) {
          return
        }
        try {
          removeLocalFallback(key)
        } catch {
          try {
            localStorage.setItem(key, serialized)
            localStorage.setItem(fallbackMetaKey(key), '1')
          } catch {
            // ignore
          }
        }
        return
      } catch {
        // Fall back to localStorage below when cache writes fail.
      }
    }
    if (getKeyGeneration(key) !== opGen || wipeGeneration !== startWipe) {
      return
    }
    try {
      localStorage.setItem(key, serialized)
      localStorage.setItem(fallbackMetaKey(key), '1')
    } catch {
      // Memory-only fallback already set.
    }
  })
}

export async function loadEncryptedSnapshot(organizer, eventSlug) {
  const key = snapshotKey(organizer, eventSlug)
  const startGen = getKeyGeneration(key)
  const startWipe = wipeGeneration

  if (memoryBlobs.has(key)) {
    return memoryBlobs.get(key)
  }

  if (hasAuthoritativeLocalFallback(key)) {
    const fallbackEnvelope = readLocalFallback(key)
    if (fallbackEnvelope) {
      memoryBlobs.set(key, fallbackEnvelope)
      return fallbackEnvelope
    }
  }

  const cache = await openCache()
  if (cache) {
    try {
      const match = await cache.match(cacheRequestForKey(key))
      if (match) {
        const envelope = await match.json()
        if (getKeyGeneration(key) !== startGen || wipeGeneration !== startWipe) {
          return memoryBlobs.has(key) ? memoryBlobs.get(key) : null
        }
        if (isUsableEnvelope(envelope)) {
          memoryBlobs.set(key, envelope)
          return envelope
        }
      }
    } catch {
      // ignore cache read or JSON parse failures
    }
  }

  if (getKeyGeneration(key) !== startGen || wipeGeneration !== startWipe) {
    return memoryBlobs.has(key) ? memoryBlobs.get(key) : null
  }

  const fallbackEnvelope = readLocalFallback(key)
  if (fallbackEnvelope) {
    memoryBlobs.set(key, fallbackEnvelope)
    return fallbackEnvelope
  }
  return null
}

export async function deleteEncryptedSnapshot(organizer, eventSlug) {
  const key = snapshotKey(organizer, eventSlug)
  memoryBlobs.delete(key)
  bumpKeyGeneration(key)
  try {
    removeLocalFallback(key)
  } catch {
    // ignore
  }
  return runSerializedForKey(key, async () => {
    const cache = await openCache()
    if (cache) {
      try {
        await cache.delete(cacheRequestForKey(key))
      } catch {
        // ignore
      }
    }
  })
}

export async function wipeAllEncryptedSnapshots() {
  memoryBlobs.clear()
  wipeGeneration += 1
  try {
    const keys = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && (key.startsWith('snapshot:') || key.startsWith(FALLBACK_META_PREFIX))) {
        keys.push(key)
      }
    }
    keys.forEach((key) => localStorage.removeItem(key))
  } catch {
    // ignore
  }
  await Promise.allSettled([...keyQueues.values()])
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(CACHE_NAME)
    } catch {
      // ignore
    }
  }
}

/** Test helper: clear in-memory blob map, session salt, and generation state between specs. */
export function clearSnapshotMemory() {
  memoryBlobs.clear()
  keyQueues.clear()
  keyGenerations.clear()
  memorySalt = null
  wipeGeneration = 0
}
