import {
  apiV1Path,
  createAuthorizedDeviceApi,
  createAuthorizedExhibitorApi,
  exhibitorApiPath,
  normalizeApiResourcePath,
  normalizeServerUrl,
  resolveApiResourceUrl,
  resolveServerUrl
} from '@/utils/serverUrl'
import { afterEach, describe, expect, it } from 'vitest'
import { ref } from 'vue'

describe('normalizeServerUrl', () => {
  it('adds https and strips trailing slashes', () => {
    expect(normalizeServerUrl('eventyay.test/')).toBe('https://eventyay.test')
    expect(normalizeServerUrl('https://eventyay.test/api///')).toBe('https://eventyay.test/api')
    expect(normalizeServerUrl('http://localhost:8000/')).toBe('http://localhost:8000')
  })

  it('returns empty string for empty, undefined, or whitespace input', () => {
    expect(normalizeServerUrl('')).toBe('')
    expect(normalizeServerUrl(undefined)).toBe('')
    expect(normalizeServerUrl(null)).toBe('')
    expect(normalizeServerUrl('   ')).toBe('')
  })

  it('unwraps reactive refs before normalizing', () => {
    expect(normalizeServerUrl(ref('  eventyay.test/v1/ '))).toBe('https://eventyay.test/v1')
  })
})

describe('resolveServerUrl', () => {
  const originalLocation = window.location

  afterEach(() => {
    window.location = originalLocation
  })

  it('returns empty string when input is empty or undefined', () => {
    expect(resolveServerUrl('')).toBe('')
    expect(resolveServerUrl(undefined)).toBe('')
  })

  it('returns page origin when API and app share same-origin or matching host', () => {
    window.location = new URL('https://checkin.example.org')
    expect(resolveServerUrl('https://checkin.example.org')).toBe('https://checkin.example.org')
    expect(resolveServerUrl('http://CHECKIN.EXAMPLE.ORG:8080/api')).toBe(
      'https://checkin.example.org'
    )
  })

  it('uses page origin when API and app share loopback hosts', () => {
    window.location = new URL('http://127.0.0.1:8085')
    expect(resolveServerUrl('http://localhost:8000')).toBe('http://127.0.0.1:8085')
    expect(resolveServerUrl('http://[::1]:8000')).toBe('http://127.0.0.1:8085')
  })

  it('keeps non-loopback remote API hosts unchanged', () => {
    window.location = new URL('https://checkin.example.org')
    expect(resolveServerUrl('https://tickets.example.org/')).toBe('https://tickets.example.org')
    window.location = new URL('http://127.0.0.1:8085')
    expect(resolveServerUrl('https://tickets.example.org')).toBe('https://tickets.example.org')
  })

  it('returns normalized string for invalid URL inputs', () => {
    window.location = new URL('https://checkin.example.org')
    expect(resolveServerUrl('http://invalid host name')).toBe('http://invalid host name')
  })
})

describe('apiV1Path', () => {
  it('builds device API paths with a single leading slash', () => {
    expect(apiV1Path('device/session')).toBe('/api/v1/device/session')
    expect(apiV1Path('/device/session')).toBe('/api/v1/device/session')
    expect(apiV1Path('///device/session')).toBe('/api/v1/device/session')
    expect(apiV1Path('')).toBe('/api/v1/')
    expect(apiV1Path(undefined)).toBe('/api/v1/')
  })
})

describe('exhibitorApiPath', () => {
  it('builds exhibitor API paths and normalizes leading slashes', () => {
    expect(exhibitorApiPath('myorg', 'myevent', 'scans/')).toBe(
      '/api/v1/event/myorg/myevent/exhibitors/scans/'
    )
    expect(exhibitorApiPath(ref('myorg'), ref('myevent'), '/summary')).toBe(
      '/api/v1/event/myorg/myevent/exhibitors/summary'
    )
  })
})

describe('resolveApiResourceUrl', () => {
  const originalLocation = window.location

  afterEach(() => {
    window.location = originalLocation
  })

  it('resolves absolute badge URLs against the reachable base', () => {
    window.location = new URL('http://127.0.0.1:8085')
    const resource = 'https://localhost:8000/api/v1/badge.pdf?download=1'
    expect(resolveApiResourceUrl(resource, 'http://localhost:8000')).toBe(
      'http://127.0.0.1:8085/api/v1/badge.pdf?download=1'
    )
  })

  it('resolves relative API resource URLs with leading slash normalization and query strings', () => {
    window.location = new URL('https://checkin.example.org')
    expect(resolveApiResourceUrl('media/badges/1.pdf?v=2', 'https://api.example.org/')).toBe(
      'https://api.example.org/media/badges/1.pdf?v=2'
    )
    expect(resolveApiResourceUrl('/media/badges/1.pdf?v=2', 'https://api.example.org/')).toBe(
      'https://api.example.org/media/badges/1.pdf?v=2'
    )
  })

  it('returns empty string when resource URL or base URL is missing', () => {
    expect(resolveApiResourceUrl('', 'https://api.example.org')).toBe('')
    expect(resolveApiResourceUrl('/media/badge.pdf', '')).toBe('')
    expect(resolveApiResourceUrl('/media/badge.pdf', undefined)).toBe('')
  })

  it('preserves malformed absolute resource URL strings gracefully', () => {
    window.location = new URL('https://checkin.example.org')
    expect(resolveApiResourceUrl('https://bad host/file.pdf', 'https://api.example.org')).toBe(
      'https://api.example.orghttps://bad host/file.pdf'
    )
  })
})

describe('normalizeApiResourcePath', () => {
  it('stores only the path and query portion of API resources', () => {
    expect(normalizeApiResourcePath('https://host.test/api/v1/foo?x=1')).toBe('/api/v1/foo?x=1')
    expect(normalizeApiResourcePath('positions/1/badge/')).toBe('/positions/1/badge/')
    expect(normalizeApiResourcePath('/positions/1/badge/?a=1&b=2')).toBe(
      '/positions/1/badge/?a=1&b=2'
    )
  })

  it('returns empty string for empty or whitespace input', () => {
    expect(normalizeApiResourcePath('')).toBe('')
    expect(normalizeApiResourcePath('   ')).toBe('')
  })
})

describe('createAuthorizedDeviceApi', () => {
  it('requires credentials before creating a client', () => {
    expect(() => createAuthorizedDeviceApi('', 'token')).toThrow(
      'Device API credentials are not configured'
    )
    expect(() => createAuthorizedDeviceApi('https://eventyay.test', '')).toThrow(
      'Device API credentials are not configured'
    )
  })

  it('configures Device authorization header, omit credentials, and extra headers', () => {
    const client = createAuthorizedDeviceApi(ref('https://eventyay.test/'), ref('secret-token'), {
      'X-Custom': '1'
    })
    expect(client.options.credentials).toBe('omit')
    expect(client.options.headers).toEqual({
      Authorization: 'Device secret-token',
      'X-Custom': '1'
    })
  })
})

describe('createAuthorizedExhibitorApi', () => {
  it('requires an exhibitor key and device credentials', () => {
    expect(() => createAuthorizedExhibitorApi('https://eventyay.test', 'token', '')).toThrow(
      'Exhibitor key is not configured'
    )
    expect(() => createAuthorizedExhibitorApi('https://eventyay.test', 'token', '   ')).toThrow(
      'Exhibitor key is not configured'
    )
    expect(() => createAuthorizedExhibitorApi('', 'token', 'exh-1')).toThrow(
      'Device API credentials are not configured'
    )
  })

  it('sets Exhibitor and Accept headers alongside Device auth', () => {
    const client = createAuthorizedExhibitorApi(
      'https://eventyay.test',
      'device-tok',
      ref('exh-key-42'),
      { 'X-Trace': 'abc' }
    )
    expect(client.options.credentials).toBe('omit')
    expect(client.options.headers).toEqual({
      Authorization: 'Device device-tok',
      Accept: 'application/json',
      Exhibitor: 'exh-key-42',
      'X-Trace': 'abc'
    })
  })
})
