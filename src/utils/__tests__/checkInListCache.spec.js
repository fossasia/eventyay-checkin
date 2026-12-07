import {
  buildCheckInListCacheKey,
  createCheckInListRequestCoordinator,
  isCheckInListCacheEntryValid,
  shouldRetryCheckInWithFreshLists
} from '@/utils/checkInListCache'
import { describe, expect, it, vi } from 'vitest'

describe('buildCheckInListCacheKey', () => {
  it('combines organizer and event slug', () => {
    expect(buildCheckInListCacheKey('acme', 'conf2026')).toBe('acme:conf2026')
  })
})

describe('isCheckInListCacheEntryValid', () => {
  it('requires matching key, list ids, and fetch timestamp', () => {
    const cache = { key: 'acme:conf2026', listIds: [1], fetchedAt: Date.now() }
    expect(isCheckInListCacheEntryValid(cache, 'acme:conf2026')).toBe(true)
    expect(isCheckInListCacheEntryValid(cache, 'other:event')).toBe(false)
    expect(isCheckInListCacheEntryValid({ ...cache, listIds: [] }, 'acme:conf2026')).toBe(false)
  })
})

describe('shouldRetryCheckInWithFreshLists', () => {
  it('retries transient and network errors but not auth failures', () => {
    expect(shouldRetryCheckInWithFreshLists({ status: 500 })).toBe(true)
    expect(shouldRetryCheckInWithFreshLists({})).toBe(true)
    expect(shouldRetryCheckInWithFreshLists({ status: 401 })).toBe(false)
    expect(shouldRetryCheckInWithFreshLists({ status: 403 })).toBe(false)
    expect(shouldRetryCheckInWithFreshLists({ status: 404 })).toBe(false)
  })
})

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createCheckInListRequestCoordinator', () => {
  it('deduplicates in-flight fetches for the same cache key', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const fetcher = vi.fn(async () => 'lists')

    const first = coordinator.run('acme:conf2026', fetcher)
    const second = coordinator.run('acme:conf2026', fetcher)

    await Promise.all([first, second])
    expect(fetcher).toHaveBeenCalledOnce()
    expect(await first).toBe('lists')
    expect(await second).toBe('lists')
  })

  it('does not clear a newer in-flight request after reset when an older request resolves', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    const fetcher1 = vi.fn(() => firstDeferred.promise)
    const fetcher2 = vi.fn(() => secondDeferred.promise)
    const fetcher3 = vi.fn(async () => 'duplicate')
    const fetcher4 = vi.fn(async () => 'next')

    const first = coordinator.run('acme:conf2026', fetcher1)
    coordinator.reset()
    const second = coordinator.run('acme:conf2026', fetcher2)

    firstDeferred.resolve('stale')
    await expect(first).resolves.toBe('stale')

    const third = coordinator.run('acme:conf2026', fetcher3)
    expect(fetcher3).not.toHaveBeenCalled()

    secondDeferred.resolve('fresh')
    expect(await second).toBe('fresh')
    expect(await third).toBe('fresh')
    expect(fetcher2).toHaveBeenCalledOnce()

    await expect(coordinator.run('acme:conf2026', fetcher4)).resolves.toBe('next')
    expect(fetcher4).toHaveBeenCalledOnce()
  })

  it('does not clear a newer in-flight request after reset when an older request rejects', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    const fetcher1 = vi.fn(() => firstDeferred.promise)
    const fetcher2 = vi.fn(() => secondDeferred.promise)
    const fetcher3 = vi.fn(async () => 'duplicate')

    const first = coordinator.run('acme:conf2026', fetcher1)
    coordinator.reset()
    const second = coordinator.run('acme:conf2026', fetcher2)

    firstDeferred.reject(new Error('stale failure'))
    await expect(first).rejects.toThrow('stale failure')

    const third = coordinator.run('acme:conf2026', fetcher3)
    expect(fetcher3).not.toHaveBeenCalled()

    secondDeferred.resolve('fresh')
    expect(await second).toBe('fresh')
    expect(await third).toBe('fresh')
  })

  it('does not clear a newer in-flight request for the same key after switching events', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const firstEventA = createDeferred()
    const eventB = createDeferred()
    const secondEventA = createDeferred()
    const fetcherA1 = vi.fn(() => firstEventA.promise)
    const fetcherB = vi.fn(() => eventB.promise)
    const fetcherA2 = vi.fn(() => secondEventA.promise)
    const fetcherA3 = vi.fn(async () => 'duplicate-a')

    const reqA1 = coordinator.run('acme:event-a', fetcherA1)
    const reqB = coordinator.run('acme:event-b', fetcherB)
    const reqA2 = coordinator.run('acme:event-a', fetcherA2)

    firstEventA.resolve('stale-a')
    eventB.resolve('b-lists')
    await expect(reqA1).resolves.toBe('stale-a')
    await expect(reqB).resolves.toBe('b-lists')

    const reqA3 = coordinator.run('acme:event-a', fetcherA3)
    expect(fetcherA3).not.toHaveBeenCalled()

    secondEventA.resolve('fresh-a')
    expect(await reqA2).toBe('fresh-a')
    expect(await reqA3).toBe('fresh-a')
  })

  it('clears in-flight state on rejection so a retry starts a fresh fetch', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const failingFetcher = vi.fn(async () => {
      throw new Error('network error')
    })
    const retryFetcher = vi.fn(async () => 'retried')

    await expect(coordinator.run('acme:conf2026', failingFetcher)).rejects.toThrow('network error')
    await expect(coordinator.run('acme:conf2026', retryFetcher)).resolves.toBe('retried')
    expect(failingFetcher).toHaveBeenCalledOnce()
    expect(retryFetcher).toHaveBeenCalledOnce()
  })
})
