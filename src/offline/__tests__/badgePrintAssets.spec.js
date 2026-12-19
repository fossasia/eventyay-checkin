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

describe('syncBadgePrintAssets after a background change', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('re-downloads the background instead of reusing stale bytes', async () => {
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: '/old.pdf', backgroundPdf: btoa('OLD-BG') }
    ])
    // The layout is refreshed with a new background and no bytes.
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: '/new.pdf' }
    ])

    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new TextEncoder().encode('NEW-BG').buffer
    }))
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, BASE)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [requestedUrl] = fetchMock.mock.calls[0]
    expect(requestedUrl).toContain('/api/v1/organizers/org/events/evt/badgelayouts/7/background/')
    expect(index.layouts['7'].backgroundPdf).toBe(btoa('NEW-BG'))
  })

  it('keeps cached bytes and skips the download when the background is unchanged', async () => {
    const index = createEmptySnapshot(BASE.organizer, BASE.eventSlug)
    index.printAssets = allPrintAssetsCached()
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: '/same.pdf', backgroundPdf: btoa('SAME-BG') }
    ])
    mergeLayoutsIntoSnapshot(index, [
      { id: 7, name: 'Default', layout: '[]', background: '/same.pdf' }
    ])

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, BASE)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(index.layouts['7'].backgroundPdf).toBe(btoa('SAME-BG'))
  })
})
