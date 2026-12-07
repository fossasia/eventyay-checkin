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
  function deferred() {
    let resolve
    let reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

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

  it('does not let an older request clear a newer in-flight request after reset for the same key', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const firstDeferred = deferred()
    const secondDeferred = deferred()
    const thirdFetcher = vi.fn(async () => 'unexpected')

    const req1 = coordinator.run('acme:conf2026', () => firstDeferred.promise)
    coordinator.reset()
    const req2 = coordinator.run('acme:conf2026', () => secondDeferred.promise)

    firstDeferred.resolve('stale')
    expect(await req1).toBe('stale')

    const req3 = coordinator.run('acme:conf2026', thirdFetcher)
    expect(thirdFetcher).not.toHaveBeenCalled()

    secondDeferred.resolve('fresh')
    expect(await req2).toBe('fresh')
    expect(await req3).toBe('fresh')
  })

  it('does not let an older request clear a newer request for the same key after switching keys', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const d1 = deferred()
    const d2 = deferred()
    const d3 = deferred()
    const fourthFetcher = vi.fn(async () => 'unexpected')

    const req1 = coordinator.run('acme:event-a', () => d1.promise)
    const req2 = coordinator.run('acme:event-b', () => d2.promise)
    const req3 = coordinator.run('acme:event-a', () => d3.promise)

    d1.resolve('old-a')
    expect(await req1).toBe('old-a')

    const req4 = coordinator.run('acme:event-a', fourthFetcher)
    expect(fourthFetcher).not.toHaveBeenCalled()

    d2.resolve('event-b')
    d3.resolve('new-a')
    expect(await req2).toBe('event-b')
    expect(await req3).toBe('new-a')
    expect(await req4).toBe('new-a')
  })

  it('clears in-flight state after rejection so subsequent calls can retry', async () => {
    const coordinator = createCheckInListRequestCoordinator()
    const failing = vi.fn(async () => {
      throw new Error('network error')
    })
    const succeeding = vi.fn(async () => 'recovered')

    await expect(coordinator.run('acme:conf2026', failing)).rejects.toThrow('network error')
    expect(await coordinator.run('acme:conf2026', succeeding)).toBe('recovered')
    expect(failing).toHaveBeenCalledOnce()
    expect(succeeding).toHaveBeenCalledOnce()
  })
})
