import { createMemoryIndex } from '@/offline/memoryIndex'
import { createEmptySnapshot } from '@/offline/normalize'
import {
  applyLocalCheckin,
  enqueuePendingRedeem,
  enqueuePendingRegistration,
  evaluateLocalRedeem,
  flushPendingRegistrations,
  MISSING_OFFLINE_DATA_MESSAGE
} from '@/offline/offlineActions'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('offlineActions', () => {
  function indexWithAttendee() {
    const snapshot = createEmptySnapshot('org', 'evt')
    snapshot.positionsBySecret['sec-1'] = {
      id: 1,
      secret: 'sec-1',
      product: 9,
      orderStatus: 'p',
      attendeeName: 'Ada',
      attendeeEmail: 'ada@example.test',
      company: '',
      jobTitle: '',
      checkins: [],
      listIds: [3],
      pdfData: { attendee_name: 'Ada' },
      searchText: 'ada ada@example.test sec-1'
    }
    return createMemoryIndex(snapshot)
  }

  it('asks to reconnect when the secret is not in the snapshot', () => {
    const index = indexWithAttendee()
    const result = evaluateLocalRedeem(index, 'unknown', { listId: 3, type: 'entry' })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('missing')
    expect(result.message).toBe(MISSING_OFFLINE_DATA_MESSAGE)
  })

  it('rejects revoked secrets', () => {
    const index = indexWithAttendee()
    index.revokedSecrets.add('sec-1')
    const result = evaluateLocalRedeem(index, 'sec-1', { listId: 3 })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('revoked')
  })

  it('queues a local check-in with a stable nonce entry', () => {
    const index = indexWithAttendee()
    const evaluation = evaluateLocalRedeem(index, 'sec-1', { listId: 3, type: 'entry' })
    expect(evaluation.ok).toBe(true)
    applyLocalCheckin(index, evaluation.position, { listId: 3, type: 'entry' })
    enqueuePendingRedeem(index, {
      secret: 'sec-1',
      lists: [3],
      type: 'entry',
      nonce: 'abc123',
      datetime: '2030-01-01T00:00:00Z'
    })
    expect(index.pendingRedeems).toHaveLength(1)
    expect(index.positionsBySecret.get('sec-1').checkins).toHaveLength(1)

    const second = evaluateLocalRedeem(index, 'sec-1', { listId: 3, type: 'entry' })
    expect(second.alreadyRedeemed).toBe(true)
  })

  it('queues live registrations without inventing a ticket secret', () => {
    const index = indexWithAttendee()
    enqueuePendingRegistration(index, {
      id: 'pending-1',
      payload: { email: 'new@example.test' },
      createdAt: '2030-01-01T00:00:00Z'
    })
    expect(index.pendingRegistrations).toHaveLength(1)
    expect(index.pendingRegistrations[0].payload.email).toBe('new@example.test')
  })

  describe('flushPendingRegistrations', () => {
    const syncOptions = {
      url: 'https://eventyay.test/',
      apitoken: 'dev-token',
      organizer: 'org',
      eventSlug: 'evt'
    }

    function paidOrderResponse(code, secret = 'new-sec') {
      return {
        code,
        status: 'p',
        positions: [
          {
            id: 42,
            secret,
            product: 9,
            attendee_name: 'Grace Hopper',
            attendee_email: 'grace@example.test',
            checkins: []
          }
        ]
      }
    }

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('reuses createdCode via GET instead of creating a duplicate order after HTTP payment failure', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-http',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'ORDER1', status: 'n' }), { status: 201 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ detail: 'unavailable' }), { status: 503 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'ORDER1', status: 'n' }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(paidOrderResponse('ORDER1')), { status: 200 })
        )
      vi.stubGlobal('fetch', fetchMock)

      const first = await flushPendingRegistrations(index, syncOptions)
      expect(first.flushed).toBe(0)
      expect(first.remaining).toHaveLength(1)
      expect(first.remaining[0].createdCode).toBe('ORDER1')

      const second = await flushPendingRegistrations(index, syncOptions)
      expect(second.flushed).toBe(1)
      expect(second.remaining).toEqual([])
      expect(index.positionsBySecret.has('new-sec')).toBe(true)

      const calls = fetchMock.mock.calls.map(([u, opts]) => `${opts.method} ${u}`)
      expect(calls).toEqual([
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER1/mark_paid/',
        'GET https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER1/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER1/mark_paid/'
      ])
    })

    it('retains createdCode when mark_paid throws a network error and resumes via GET', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-net',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'ORDER2', status: 'n' }), { status: 201 })
        )
        .mockRejectedValueOnce(new TypeError('network reset'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'ORDER2', status: 'n' }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(paidOrderResponse('ORDER2', 'sec-net')), { status: 200 })
        )
      vi.stubGlobal('fetch', fetchMock)

      const first = await flushPendingRegistrations(index, syncOptions)
      expect(first.flushed).toBe(0)
      expect(first.remaining[0].createdCode).toBe('ORDER2')

      const second = await flushPendingRegistrations(index, syncOptions)
      expect(second.flushed).toBe(1)
      expect(second.remaining).toEqual([])
      expect(index.positionsBySecret.has('sec-net')).toBe(true)

      const calls = fetchMock.mock.calls.map(([u, opts]) => `${opts.method} ${u}`)
      expect(calls).toEqual([
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER2/mark_paid/',
        'GET https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER2/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/ORDER2/mark_paid/'
      ])
    })

    it('finishes an already-paid known order without calling mark_paid again', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-paid',
        createdCode: 'ORDER3',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(paidOrderResponse('ORDER3', 'sec-paid')), { status: 200 })
        )
      vi.stubGlobal('fetch', fetchMock)

      const result = await flushPendingRegistrations(index, syncOptions)
      expect(result.flushed).toBe(1)
      expect(result.remaining).toEqual([])
      expect(index.positionsBySecret.has('sec-paid')).toBe(true)
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(fetchMock.mock.calls[0][1].method).toBe('GET')
    })

    it('preserves createdCode and does not call mark_paid when retrieving known order fails', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-get-fail',
        createdCode: 'ORDER4',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ detail: 'bad gateway' }), { status: 502 })
        )
        .mockRejectedValueOnce(new TypeError('offline'))
      vi.stubGlobal('fetch', fetchMock)

      const first = await flushPendingRegistrations(index, syncOptions)
      expect(first.flushed).toBe(0)
      expect(first.remaining).toHaveLength(1)
      expect(first.remaining[0].createdCode).toBe('ORDER4')

      const second = await flushPendingRegistrations(index, syncOptions)
      expect(second.flushed).toBe(0)
      expect(second.remaining).toHaveLength(1)
      expect(second.remaining[0].createdCode).toBe('ORDER4')

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls.every(([, opts]) => opts.method === 'GET')).toBe(true)
    })

    it('clears stale createdCode on 404 so a later flush can recreate the missing order', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-missing',
        createdCode: 'GONE1',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'NEW1', status: 'n' }), { status: 201 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(paidOrderResponse('NEW1', 'sec-recreated')), { status: 200 })
        )
      vi.stubGlobal('fetch', fetchMock)

      const first = await flushPendingRegistrations(index, syncOptions)
      expect(first.flushed).toBe(0)
      expect(first.remaining).toHaveLength(1)
      expect(first.remaining[0].createdCode).toBeUndefined()

      const second = await flushPendingRegistrations(index, syncOptions)
      expect(second.flushed).toBe(1)
      expect(second.remaining).toEqual([])
      expect(index.positionsBySecret.has('sec-recreated')).toBe(true)

      const calls = fetchMock.mock.calls.map(([u, opts]) => `${opts.method} ${u}`)
      expect(calls).toEqual([
        'GET https://eventyay.test/api/v1/organizers/org/events/evt/orders/GONE1/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/',
        'POST https://eventyay.test/api/v1/organizers/org/events/evt/orders/NEW1/mark_paid/'
      ])
    })

    it('stops retrying and records terminal failure when known order was canceled', async () => {
      const index = indexWithAttendee()
      enqueuePendingRegistration(index, {
        id: 'pending-canceled',
        createdCode: 'CANC1',
        payload: { email: 'grace@example.test' },
        createdAt: '2030-01-01T00:00:00Z'
      })

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'CANC1', status: 'c', positions: [] }), {
            status: 200
          })
        )
      vi.stubGlobal('fetch', fetchMock)

      const result = await flushPendingRegistrations(index, syncOptions)
      expect(result.flushed).toBe(0)
      expect(result.remaining).toEqual([])
      expect(result.failed).toHaveLength(1)
      expect(result.failed[0].createdCode).toBe('CANC1')
      expect(result.failed[0].lastError).toBe('order_c')
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(fetchMock.mock.calls[0][1].method).toBe('GET')
    })
  })
})
