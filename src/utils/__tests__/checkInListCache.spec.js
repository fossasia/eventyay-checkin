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
  it('does not let an older request clear a newer in-flight request after reset', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const cacheKey = 'acme:conf2026'

    let resolveFirst
    const firstFetcher = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        })
    )

    const first = coordinator.run(cacheKey, firstFetcher)
    await Promise.resolve()

    coordinator.reset()

    let resolveSecond
    const secondFetcher = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve
        })
    )

    const second = coordinator.run(cacheKey, secondFetcher)
    await Promise.resolve()

    resolveFirst('old lists')
    await first

    const duplicateFetcher = vi.fn(async () => 'unexpected duplicate')
    const third = coordinator.run(cacheKey, duplicateFetcher)

    await Promise.resolve()

    resolveSecond('new lists')

    const results = await Promise.all([second, third])

    expect(duplicateFetcher).not.toHaveBeenCalled()
    expect(results).toEqual(['new lists', 'new lists'])
  })

  it('marks stale requests as not current after reset', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    let firstIsCurrent
    let secondIsCurrent

    const first = coordinator.run('acme:conf2026', async (isCurrent) => {
      firstIsCurrent = isCurrent
      return 'old lists'
    })

    await first

    coordinator.reset()

    const second = coordinator.run('acme:conf2026', async (isCurrent) => {
      secondIsCurrent = isCurrent
      return 'new lists'
    })

    await second

    expect(firstIsCurrent()).toBe(false)
    expect(secondIsCurrent()).toBe(true)
  })

  it('marks an older request as stale when a different cache key starts', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    let firstIsCurrent
    let secondIsCurrent

    await coordinator.run('acme:event1', async (isCurrent) => {
      firstIsCurrent = isCurrent
      return 'event 1'
    })

    await coordinator.run('acme:event2', async (isCurrent) => {
      secondIsCurrent = isCurrent
      return 'event 2'
    })

    expect(firstIsCurrent()).toBe(false)
    expect(secondIsCurrent()).toBe(true)
  })

})
