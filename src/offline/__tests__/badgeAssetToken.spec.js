import { PRINT_ASSET_PATHS, syncBadgePrintAssets } from '@/offline/badgePrintAssets'
import { createMemoryIndex } from '@/offline/memoryIndex'
import { createEmptySnapshot, mergeLayoutsIntoSnapshot } from '@/offline/normalize'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
})

const SERVER = 'https://eventyay.example.test'

function indexWithBackground(background) {
  const snapshot = createEmptySnapshot('org', 'evt')
  mergeLayoutsIntoSnapshot(snapshot, [{ id: 7, layout: '[]', background }])
  const index = createMemoryIndex(snapshot)
  // Fonts and logos are already cached, so only the background is requested.
  index.printAssets = Object.fromEntries(
    Object.keys(PRINT_ASSET_PATHS).map((key) => [key, 'cached'])
  )
  return index
}

// The background endpoint returns nothing, so the sync falls back to the layout's background URL.
function stubFetch() {
  const fetchMock = vi.fn(async (url) =>
    String(url).includes('/badgelayouts/7/background/')
      ? { ok: false, arrayBuffer: async () => new ArrayBuffer(0) }
      : { ok: true, arrayBuffer: async () => new TextEncoder().encode('pdf').buffer }
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function sync(index) {
  await syncBadgePrintAssets(index, {
    url: SERVER,
    apitoken: 'device-token',
    organizer: 'org',
    eventSlug: 'evt'
  })
}

describe('syncBadgePrintAssets device token', () => {
  it('does not send the device token to a background on another host', async () => {
    const index = indexWithBackground('https://media.other.test/bg.pdf')
    const fetchMock = stubFetch()

    await sync(index)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [endpoint, background] = fetchMock.mock.calls
    expect(endpoint[0]).toMatch(/\/badgelayouts\/7\/background\/$/)
    expect(endpoint[1].headers.Authorization).toBe('Device device-token')
    expect(background[0]).toBe('https://media.other.test/bg.pdf')
    expect(background[1].headers).not.toHaveProperty('Authorization')
    expect(atob(index.layouts.get('7').backgroundPdf)).toBe('pdf')
  })

  it('still sends the device token to a background on the check-in server', async () => {
    const index = indexWithBackground(`${SERVER}/media/pub/bg.pdf`)
    const fetchMock = stubFetch()

    await sync(index)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const background = fetchMock.mock.calls[1]
    expect(background[0]).toBe(`${SERVER}/media/pub/bg.pdf`)
    expect(background[1].headers.Authorization).toBe('Device device-token')
  })
})
