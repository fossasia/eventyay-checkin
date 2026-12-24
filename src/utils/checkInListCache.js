
export function buildCheckInListCacheKey(organizer, eventSlug) {
  return `${organizer}:${eventSlug}`
}

export function isCheckInListCacheEntryValid(cache, cacheKey) {
  return cache.key === cacheKey && cache.listIds.length > 0 && cache.fetchedAt > 0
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
  let inFlightRequest = null
  let inFlightCacheKey = ''
  let activeRequestId = 0

  async function run(cacheKey, fetcher) {
    if (inFlightRequest && inFlightCacheKey === cacheKey) {
      return inFlightRequest
    }

    const requestId = ++activeRequestId
    inFlightCacheKey = cacheKey

    const request = Promise.resolve()
      .then(() => fetcher(() => activeRequestId === requestId))
      .finally(() => {
        if (inFlightRequest === request) {
          inFlightRequest = null
          inFlightCacheKey = ''
        }
      })

    inFlightRequest = request

    return request
  }

  function reset() {
    activeRequestId++
    inFlightRequest = null
    inFlightCacheKey = ''
  }

  return { run, reset }
}
