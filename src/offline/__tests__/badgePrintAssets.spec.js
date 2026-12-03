import { PRINT_ASSET_PATHS, syncBadgePrintAssets } from '@/offline/badgePrintAssets'
import { createMemoryIndex } from '@/offline/memoryIndex'
import { createEmptySnapshot, mergeLayoutsIntoSnapshot } from '@/offline/normalize'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('syncBadgePrintAssets', () => {
  it('downloads the new background after the layout background changes', async () => {
    const snapshot = createEmptySnapshot('org', 'evt')
    mergeLayoutsIntoSnapshot(snapshot, [
      { id: 7, layout: '[]', background: '/media/pub/old.pdf', backgroundPdf: btoa('old-pdf') }
    ])
    mergeLayoutsIntoSnapshot(snapshot, [{ id: 7, layout: '[]', background: '/media/pub/new.pdf' }])
    const index = createMemoryIndex(snapshot)
    // Fonts and logos are already cached, so the only request is for the background.
    index.printAssets = Object.fromEntries(
      Object.keys(PRINT_ASSET_PATHS).map((key) => [key, 'cached'])
    )
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new TextEncoder().encode('new-pdf').buffer
    }))
    vi.stubGlobal('fetch', fetchMock)

    await syncBadgePrintAssets(index, {
      url: 'https://eventyay.example.test',
      apitoken: 'device-token',
      organizer: 'org',
      eventSlug: 'evt'
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/api\/v1\/organizers\/org\/events\/evt\/badgelayouts\/7\/background\/$/
    )
    expect(atob(index.layouts.get('7').backgroundPdf)).toBe('new-pdf')
  })
})
