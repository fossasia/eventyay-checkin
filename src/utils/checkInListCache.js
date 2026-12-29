
export function buildCheckInListCacheKey(organizer, eventSlug) {
  return `${organizer}:${eventSlug}`
}

export function isCheckInListCacheEntryValid(cache, cacheKey) {
  return Boolean(
    cache &&
    cache.key === cacheKey &&
    Array.isArray(cache.listIds) &&
    cache.listIds.length > 0 &&
    cache.fetchedAt > 0
  )
}

export function createEmptyCheckInListCache() {
  return { key: '', listIds: [], fetchedAt: 0 }
}

export function createCheckInListCache(cacheKey, listIds, fetchedAt = Date.now()) {
  return { key: cacheKey, listIds, fetchedAt }
}

export function shouldRetryCheckInWithFreshLists(error) {
  const status = error?.response?.status ?? error?.status

  if (status === 401 || status === 403) {
    return false
  }

  if (!status) {
    return true
  }

  return status >= 500
}

export function createCheckInListRequestCoordinator() {
  const inFlightRequests = new Map()
  const requestIds = new Map()
  let generation = 0

  async function run(cacheKey, fetcher) {
    if (inFlightRequests.has(cacheKey)) {
      return inFlightRequests.get(cacheKey)
    }

    const requestId = (requestIds.get(cacheKey) || 0) + 1
    const requestGeneration = generation

    requestIds.set(cacheKey, requestId)

    const isCurrent = () =>
      generation === requestGeneration &&
      requestIds.get(cacheKey) === requestId

    const request = Promise.resolve()
      .then(() => fetcher(isCurrent))
      .finally(() => {
        if (inFlightRequests.get(cacheKey) === request) {
          inFlightRequests.delete(cacheKey)
        }
      })

    inFlightRequests.set(cacheKey, request)

    return request
  }

  function reset(cacheKey = null) {
    if (cacheKey !== null) {
      requestIds.set(cacheKey, (requestIds.get(cacheKey) || 0) + 1)
      inFlightRequests.delete(cacheKey)
      return
    }

    generation++
    inFlightRequests.clear()
    requestIds.clear()
  }

  return { run, reset }
}
