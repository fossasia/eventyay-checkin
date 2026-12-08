import {
  DEVICE_PROFILE_DENIED_MESSAGE,
  DeviceProfileDeniedError,
  LEAD_SCAN_PROFILE_DENIED_MESSAGE,
  getDeviceErrorDetail,
  getDeviceErrorMessage,
  getDeviceErrorStatus,
  getExhibitorErrorMessage,
  handleDeviceApiError,
  handleExhibitorApiError,
  isDeviceAuthFailure,
  isDeviceProfileDenied,
  isExhibitorApiError,
  raiseIfDeviceApiError
} from '@/utils/deviceErrors'
import { describe, expect, it, vi } from 'vitest'

describe('getDeviceErrorStatus and getDeviceErrorDetail', () => {
  it('extracts status and detail across direct, response, and cause shapes', () => {
    expect(getDeviceErrorStatus({ response: { status: 403 } })).toBe(403)
    expect(getDeviceErrorStatus({ status: 401 })).toBe(401)
    expect(getDeviceErrorStatus({})).toBe(0)

    expect(getDeviceErrorDetail(new DeviceProfileDeniedError('Custom denial reason'))).toBe(
      DEVICE_PROFILE_DENIED_MESSAGE
    )
    expect(getDeviceErrorDetail({ body: 'Plain text error' })).toBe('Plain text error')
    expect(getDeviceErrorDetail({ response: { data: { message: 'Nested message' } } })).toBe(
      'Nested message'
    )
    expect(getDeviceErrorDetail({ cause: { body: { error: 'Cause error' } } })).toBe('Cause error')
    expect(getDeviceErrorDetail(null)).toBe('')
  })
})

describe('isDeviceAuthFailure', () => {
  it('treats 401 with token, credential, revoked, uninitialized, or empty detail as auth failure', () => {
    expect(isDeviceAuthFailure({ status: 401 })).toBe(true)
    expect(isDeviceAuthFailure({ status: 401, body: { detail: 'Invalid token.' } })).toBe(true)
    expect(
      isDeviceAuthFailure({
        status: 401,
        body: { detail: 'Authentication credentials were not provided.' }
      })
    ).toBe(true)
    expect(
      isDeviceAuthFailure({
        status: 401,
        body: { detail: 'Device access has been revoked.' }
      })
    ).toBe(true)
    expect(
      isDeviceAuthFailure({
        status: 401,
        body: { detail: 'This device has not been initialized.' }
      })
    ).toBe(true)
  })

  it('does not treat 401 with unrelated detail as device auth failure', () => {
    expect(
      isDeviceAuthFailure({ status: 401, body: { detail: 'Temporary upstream outage' } })
    ).toBe(false)
  })

  it('treats revoked, missing-credentials, or invalid token 403 responses as auth failures', () => {
    expect(
      isDeviceAuthFailure({
        status: 403,
        body: { detail: 'Invalid token.' }
      })
    ).toBe(true)
    expect(
      isDeviceAuthFailure({
        status: 403,
        body: { detail: 'Credentials were not provided.' }
      })
    ).toBe(true)
    expect(
      isDeviceAuthFailure({
        status: 403,
        body: { detail: 'Device access has been revoked.' }
      })
    ).toBe(true)
  })

  it('does not treat profile denial, uninitialized 403, or exhibitor API errors as device auth failures', () => {
    expect(
      isDeviceAuthFailure({
        status: 403,
        body: { detail: 'Request denied by device security profile.' }
      })
    ).toBe(false)
    expect(
      isDeviceAuthFailure({
        status: 403,
        body: { detail: 'This device has not been initialized.' }
      })
    ).toBe(false)
    expect(
      isDeviceAuthFailure({
        status: 401,
        url: '/api/v1/event/org/ev/exhibitors/scans/',
        body: { detail: 'Invalid exhibitor key' }
      })
    ).toBe(false)
    expect(
      isDeviceAuthFailure({
        status: 401,
        body: { success: false, detail: 'Invalid token.' }
      })
    ).toBe(false)
  })
})

describe('isDeviceProfileDenied and isExhibitorApiError', () => {
  it('detects profile denial from API responses and custom errors', () => {
    expect(
      isDeviceProfileDenied({
        status: 403,
        body: { detail: 'Request denied by device security profile.' }
      })
    ).toBe(true)
    expect(isDeviceProfileDenied(new DeviceProfileDeniedError())).toBe(true)
    expect(isDeviceProfileDenied({ status: 403, body: { detail: 'Forbidden' } })).toBe(false)
  })

  it('identifies exhibitor errors by URL or body shape', () => {
    expect(isExhibitorApiError({ url: 'https://host/api/v1/event/o/e/exhibitors/scan' })).toBe(true)
    expect(isExhibitorApiError({ body: { success: false } })).toBe(true)
    expect(isExhibitorApiError({ body: { detail: 'Nope' } })).toBe(false)
  })
})

describe('handleDeviceApiError and raiseIfDeviceApiError', () => {
  it('logs out on auth failures', () => {
    const processApi = { handleAuthError: vi.fn() }
    const handled = handleDeviceApiError({ status: 401 }, processApi)
    expect(handled).toBe(true)
    expect(processApi.handleAuthError).toHaveBeenCalledOnce()
  })

  it('invokes profile-denied callback without logging out', () => {
    const processApi = { handleAuthError: vi.fn() }
    const onProfileDenied = vi.fn()
    const error = {
      status: 403,
      body: { detail: 'Request denied by device security profile.' }
    }
    const handled = handleDeviceApiError(error, processApi, { onProfileDenied })
    expect(handled).toBe(true)
    expect(processApi.handleAuthError).not.toHaveBeenCalled()
    expect(onProfileDenied).toHaveBeenCalledWith(DEVICE_PROFILE_DENIED_MESSAGE)
  })

  it('returns false when error is neither auth failure nor profile denial', () => {
    const processApi = { handleAuthError: vi.fn() }
    expect(handleDeviceApiError({ status: 500 }, processApi)).toBe(false)
    expect(processApi.handleAuthError).not.toHaveBeenCalled()
  })

  it('re-throws auth failures after logout and converts profile denials in raiseIfDeviceApiError', () => {
    const processApi = { handleAuthError: vi.fn() }
    const authErr = { status: 401 }
    expect(() => raiseIfDeviceApiError(authErr, processApi)).toThrow(authErr)
    expect(processApi.handleAuthError).toHaveBeenCalledOnce()

    const deniedErr = {
      status: 403,
      body: { detail: 'Request denied by device security profile.' }
    }
    expect(() => raiseIfDeviceApiError(deniedErr, processApi)).toThrow(DeviceProfileDeniedError)
    expect(() => raiseIfDeviceApiError({ status: 500 }, processApi)).not.toThrow()
  })
})

describe('getExhibitorErrorMessage and handleExhibitorApiError', () => {
  it('maps 401 device token failures, detail errors, and missing detail to clear messages', () => {
    expect(
      getExhibitorErrorMessage({
        status: 401,
        url: '/api/v1/event/o/e/exhibitors/scan',
        body: { detail: 'Device access has been revoked' }
      })
    ).toBe('Device authentication failed. Register this device again from the organizer dashboard.')

    expect(
      getExhibitorErrorMessage({
        status: 401,
        url: '/api/v1/event/o/e/exhibitors/scan',
        body: { detail: 'Unknown exhibitor key' }
      })
    ).toBe('Unknown exhibitor key')

    expect(
      getExhibitorErrorMessage({
        status: 401,
        url: '/api/v1/event/o/e/exhibitors/scan'
      })
    ).toBe(
      'Exhibitor authentication failed. Open exhibitor sign-in and enter your exhibitor key again.'
    )
  })

  it('returns lead-scan vs generic device profile denial messages on 403', () => {
    expect(
      getExhibitorErrorMessage({
        status: 403,
        url: '/api/v1/event/o/e/exhibitors/scan',
        body: { detail: 'Request denied by device security profile.' }
      })
    ).toBe(LEAD_SCAN_PROFILE_DENIED_MESSAGE)

    expect(
      getExhibitorErrorMessage({
        status: 403,
        body: { detail: 'Request denied by device security profile.' }
      })
    ).toBe(DEVICE_PROFILE_DENIED_MESSAGE)
  })

  it('handles exhibitor 401 errors without logging out the device', () => {
    const processApi = { handleAuthError: vi.fn() }
    const onError = vi.fn()
    const onProfileDenied = vi.fn()

    handleExhibitorApiError(
      { status: 401, url: '/api/v1/event/o/e/exhibitors/scans', body: { detail: 'Bad key' } },
      processApi,
      { onError, onProfileDenied }
    )
    expect(processApi.handleAuthError).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith('Bad key')
    expect(onProfileDenied).not.toHaveBeenCalled()
  })

  it('handles device auth failure, profile denial, and generic error callbacks', () => {
    const processApi = { handleAuthError: vi.fn() }
    const onError = vi.fn()
    const onProfileDenied = vi.fn()

    handleExhibitorApiError({ status: 401 }, processApi, { onError, onProfileDenied })
    expect(processApi.handleAuthError).toHaveBeenCalledOnce()

    handleExhibitorApiError(
      {
        status: 403,
        url: '/api/v1/event/o/e/exhibitors/scans',
        body: { detail: 'Request denied by device security profile.' }
      },
      processApi,
      { onError, onProfileDenied }
    )
    expect(onProfileDenied).toHaveBeenCalledWith(LEAD_SCAN_PROFILE_DENIED_MESSAGE)

    handleExhibitorApiError(new Error('Internal Server Error'), processApi, { onError })
    expect(onError).toHaveBeenCalledWith('Lead scan request failed.')
  })
})

describe('getDeviceErrorMessage', () => {
  it('returns profile denial guidance for blocked actions', () => {
    expect(
      getDeviceErrorMessage({
        status: 403,
        body: { detail: 'Request denied by device security profile.' }
      })
    ).toBe(DEVICE_PROFILE_DENIED_MESSAGE)
  })

  it('formats object validation errors and array field errors', () => {
    expect(
      getDeviceErrorMessage({
        body: {
          name: ['This field is required.', 'Must be unique.'],
          meta: { code: 'invalid' },
          status: 'bad'
        }
      })
    ).toBe('name: This field is required., Must be unique.; meta: {"code":"invalid"}; status: bad')
  })

  it('prefers body.error, falls back to detail, Error message, and safe fallback', () => {
    expect(getDeviceErrorMessage({ body: { error: 'Explicit error' } })).toBe('Explicit error')
    expect(getDeviceErrorMessage({ body: { detail: 'List not found' } })).toBe('List not found')
    expect(getDeviceErrorMessage(new Error('network down'), 'Try again')).toBe('network down')
    expect(
      getDeviceErrorMessage(new Error('Unauthorized'), 'Try again', { hideHttpStatusText: true })
    ).toBe('Try again')
    expect(getDeviceErrorMessage(null, 'Safe fallback')).toBe('Safe fallback')
  })
})
