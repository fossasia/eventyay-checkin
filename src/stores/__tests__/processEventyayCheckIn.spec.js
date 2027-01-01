
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEventyayApi } from '@/stores/eventyayapi'
import { useProcessEventyayCheckInStore } from '@/stores/processEventyayCheckIn'

const { mockGet } = vi.hoisted(() => ({
  mockGet: vi.fn()
}))

vi.mock('@/utils/serverUrl', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createAuthorizedDeviceApi: vi.fn(() => ({
      get: mockGet
    }))
  }
})

function deferred() {
  let resolve
  const promise = new Promise((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('processEventyayCheckIn store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockGet.mockReset()

    const apiStore = useEventyayApi()
    apiStore.setApiCred('test-token', 'https://example.com', 'test-org')
    apiStore.setEvent('event-a', 'Event A')
  })

  it('keeps concurrent draft event list requests isolated from shared state', async () => {
    const store = useProcessEventyayCheckInStore()

    const sharedLists = [{ id: 999, name: 'Main screen list' }]
    store.availableCheckInLists = sharedLists

    const eventAResponse = deferred()
    const eventBResponse = deferred()

    mockGet.mockImplementation((path) => {
      if (path.includes('/events/event-a/')) {
        return eventAResponse.promise
      }
      if (path.includes('/events/event-b/')) {
        return eventBResponse.promise
      }
      throw new Error(`Unexpected API path: ${path}`)
    })

    const requestA = store.getCheckInListDetails({ eventSlug: 'event-a' })
    const requestB = store.getCheckInListDetails({ eventSlug: 'event-b' })

    const eventBLists = [{ id: 2, name: 'Event B list' }]
    eventBResponse.resolve(eventBLists)

    await expect(requestB).resolves.toEqual(eventBLists)

    const eventALists = [{ id: 1, name: 'Event A list' }]
    eventAResponse.resolve(eventALists)

    await expect(requestA).resolves.toEqual(eventALists)

    expect(mockGet).toHaveBeenCalledTimes(2)
    expect(store.availableCheckInLists).toEqual(sharedLists)
  })

  it('publishes accepted draft list details to shared state and cache', async () => {
    const store = useProcessEventyayCheckInStore()

    const sharedLists = [{ id: 999, name: 'Old shared list' }]
    store.availableCheckInLists = sharedLists

    const draftLists = [
      { id: 1, name: 'Updated list A' },
      { id: 2, name: 'New list B' }
    ]

    mockGet.mockResolvedValue(draftLists)

    const fetchedLists = await store.getCheckInListDetails({
      eventSlug: 'event-a'
    })

    expect(store.availableCheckInLists).toEqual(sharedLists)

    store.publishCheckInListDetails({
      eventSlug: 'event-a',
      lists: fetchedLists
    })

    expect(store.availableCheckInLists).toEqual(draftLists)

    await expect(store.getCheckInLists()).resolves.toEqual(['1', '2'])
    expect(mockGet).toHaveBeenCalledTimes(1)
  })

  it('does not publish draft lists for an event that is not active', async () => {
    const store = useProcessEventyayCheckInStore()
    const sharedLists = [{ id: 999, name: 'Main screen list' }]

    store.availableCheckInLists = sharedLists

    store.publishCheckInListDetails({
      eventSlug: 'event-b',
      lists: [{ id: 2, name: 'Event B list' }]
    })

    expect(store.availableCheckInLists).toEqual(sharedLists)

    mockGet.mockResolvedValue([{ id: 999, name: 'Main screen list' }])

    await expect(store.getCheckInLists()).resolves.toEqual(['999'])
    expect(mockGet).toHaveBeenCalledTimes(1)
  })

  it('does not let an older request overwrite newly published list details', async () => {
    const store = useProcessEventyayCheckInStore()
    const staleResponse = deferred()

    mockGet.mockReturnValue(staleResponse.promise)

    const staleRequest = store.getCheckInLists()

    await Promise.resolve()

    expect(mockGet).toHaveBeenCalledTimes(1)

    const publishedLists = [
      { id: 1, name: 'New published list' }
    ]

    store.publishCheckInListDetails({
      eventSlug: 'event-a',
      lists: publishedLists
    })

    staleResponse.resolve([
      { id: 10, name: 'Old stale list' }
    ])

    await expect(staleRequest).resolves.toEqual(['10'])

    expect(store.availableCheckInLists).toEqual(publishedLists)
    await expect(store.getCheckInLists()).resolves.toEqual(['1'])
    expect(mockGet).toHaveBeenCalledTimes(1)
  })
})
