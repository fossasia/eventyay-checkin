import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRINT_ASSET_PATHS, syncBadgePrintAssets } from '@/offline/badgePrintAssets'
import { createEmptySnapshot, mergeLayoutsIntoSnapshot } from '@/offline/normalize'

const BASE = {
  url: 'https://api.example.test',
  apitoken: 'token',
  organizer: 'org',
  eventSlug: 'evt'
}

// Every print font/image is already cached, so only the background is fetched.
function allPrintAssetsCached() {
  return Object.fromEntries(Object.keys(PRINT_ASSET_PATHS).map((key) => [key, 'Zm9udA==']))
}

describe('syncBadgePrintAssets asset requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends the device token only to the configured server origin', async () => {
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: 'https://cdn.other.test/bg.pdf' }
    ])

    // The server background endpoint fails, so the absolute layout URL is the fallback.
    const fetchMock = vi.fn(async (requestedUrl) => {
      if (requestedUrl.startsWith(BASE.url)) {
        return { ok: false }
      }
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode('CDN-BG').buffer }
    })
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, BASE)

    const [serverUrl, serverInit] = fetchMock.mock.calls[0]
    const [otherUrl, otherInit] = fetchMock.mock.calls[1]
    expect(serverUrl.startsWith(BASE.url)).toBe(true)
    expect(serverInit.headers.Authorization).toBe('Device token')
    expect(otherUrl).toBe('https://cdn.other.test/bg.pdf')
    expect(otherInit.headers.Authorization).toBeUndefined()
    expect(index.layouts['7'].backgroundPdf).toBe(btoa('CDN-BG'))
  })

  it('gives every asset request a timeout signal', async () => {
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [{ id: 7, name: 'Default', layout: '[]', background: '/bg.pdf' }])

    const fetchMock = vi.fn(async () => ({ ok: false }))
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, BASE)

    expect(fetchMock.mock.calls.length).toBeGreaterThan(0)
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.signal).toBeInstanceOf(AbortSignal)
    }
  })
})
