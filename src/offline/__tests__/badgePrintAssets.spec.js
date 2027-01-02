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
    vi.useRealTimers()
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

  it('sends the device token to the configured origin when the app runs on the same host', async () => {
    // Same hostname, another port: resolveServerUrl rewrites API calls to the page origin.
    const { protocol, hostname } = window.location
    const serverOrigin = `${protocol}//${hostname}:8000`
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: `${serverOrigin}/bg.pdf` },
      { id: 8, name: 'Other', layout: '[]', background: `${protocol}//${hostname}:9000/bg.pdf` }
    ])

    const fetchMock = vi.fn(async () => ({ ok: false }))
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, { ...BASE, url: serverOrigin })

    const tokenFor = (wanted) =>
      fetchMock.mock.calls.find(([requestedUrl]) => requestedUrl === wanted)[1].headers
        .Authorization
    expect(tokenFor(`${serverOrigin}/bg.pdf`)).toBe('Device token')
    expect(tokenFor(`${protocol}//${hostname}:9000/bg.pdf`)).toBeUndefined()
  })

  it('aborts a stalled request after 30 seconds and still finishes the sync', async () => {
    vi.useFakeTimers()
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    delete index.printAssets.regular
    mergeLayoutsIntoSnapshot(index, [{ id: 7, name: 'Default', layout: '[]' }])

    const untilAborted = (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    // The background stalls before the response; the font answers normally.
    const fetchMock = vi.fn((requestedUrl, { signal }) =>
      requestedUrl.endsWith('/background/')
        ? untilAborted(signal)
        : Promise.resolve({
            ok: true,
            arrayBuffer: async () => new TextEncoder().encode('FONT').buffer
          })
    )
    vi.stubGlobal('fetch', fetchMock)

    const sync = syncBadgePrintAssets(index, BASE)
    const { signal } = fetchMock.mock.calls[0][1]
    await vi.advanceTimersByTimeAsync(29999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    await sync

    expect(index.layouts['7'].backgroundPdf).toBeNull()
    expect(index.printAssets.regular).toBe(btoa('FONT'))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts when the response body stalls', async () => {
    vi.useFakeTimers()
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [{ id: 7, name: 'Default', layout: '[]' }])

    const fetchMock = vi.fn(async (_, { signal }) => ({
      ok: true,
      arrayBuffer: () =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        })
    }))
    vi.stubGlobal('fetch', fetchMock)

    const sync = syncBadgePrintAssets(index, BASE)
    await vi.advanceTimersByTimeAsync(30000)
    await sync

    expect(index.layouts['7'].backgroundPdf).toBeNull()
  })
})
