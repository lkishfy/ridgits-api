import { afterEach, describe, expect, it, vi } from 'vitest'

const bookings = new Map<string, Record<string, unknown>>()
vi.mock('@/lib/support/bookings', () => ({
  getBooking: async (id: string) => {
    const booking = bookings.get(id)
    if (!booking) throw new Error('not found')
    return booking
  },
}))
vi.mock('@/lib/support/coaches', () => ({
  getCoach: async () => ({ id: 'tanya', coachEmail: 'coach@example.com' }),
}))
let unsigned: string[] = []
vi.mock('@/lib/support/documents', () => ({ unsignedRequiredDocuments: async () => unsigned }))
vi.mock('@/lib/support/notifications', () => ({ notifyOtherSideOfJoin: vi.fn() }))
vi.mock('@/lib/firebase-admin', () => ({
  getDb: () => ({}),
  getStorageInstance: () => ({}),
  normalizeFirebasePrivateKey: (key: string) => key,
}))

import { bookingIdFromRoom, joinCall, joinWindow, parseLiveKitWebhook, roomNameFor, transcriptFromDeepgram } from '@/lib/support/calls'

const HOUR = 60 * 60 * 1000
const saved = { ...process.env }

function configure() {
  process.env.LIVEKIT_URL = 'wss://example.livekit.cloud'
  process.env.LIVEKIT_API_KEY = 'APItestkey'
  process.env.LIVEKIT_API_SECRET = 'a-test-secret-that-is-long-enough-000'
}

function booking(overrides: Record<string, unknown> = {}) {
  const startMs = Date.now() + 5 * 60 * 1000
  const value = {
    id: 'b1',
    uid: 'member-uid',
    coachId: 'tanya',
    coachFirstName: 'Tanya',
    userName: 'Sam',
    status: 'confirmed',
    startMs,
    endMs: startMs + HOUR / 2,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + HOUR / 2).toISOString(),
    ...overrides,
  }
  bookings.set(value.id as string, value)
  return value
}

const member = { uid: 'member-uid', email: 'sam@example.com', emailVerified: true }
const coach = { uid: 'coach-uid', email: 'Coach@Example.com', emailVerified: true }

afterEach(() => {
  process.env = { ...saved }
  bookings.clear()
})

describe('join window', () => {
  const start = 1_800_000_000_000
  const end = start + HOUR / 2
  it('opens 10 minutes before and closes 15 minutes after', () => {
    expect(joinWindow(start, end, start - 11 * 60 * 1000)).toBe('early')
    expect(joinWindow(start, end, start - 9 * 60 * 1000)).toBe('open')
    expect(joinWindow(start, end, end + 14 * 60 * 1000)).toBe('open')
    expect(joinWindow(start, end, end + 16 * 60 * 1000)).toBe('over')
  })
})

describe('room names', () => {
  it('round-trips a booking id and ignores other rooms', () => {
    expect(bookingIdFromRoom(roomNameFor('abc-123'))).toBe('abc-123')
    expect(bookingIdFromRoom('some-other-room')).toBeNull()
    expect(bookingIdFromRoom(undefined)).toBeNull()
  })
})

describe('joining a call', () => {
  function claims(token: string) {
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, any>
  }

  it('gives the member a pass to only their own room', async () => {
    configure()
    booking()
    const pass = await joinCall('b1', member)
    expect(pass.role).toBe('member')
    expect(pass.otherName).toBe('Tanya')
    const payload = claims(pass.token)
    expect(payload.sub).toBe('member-member-uid')
    expect(payload.video).toMatchObject({ room: 'support-b1', roomJoin: true, canPublish: true, canSubscribe: true })
    expect(payload.video.roomAdmin).toBeUndefined()
  })

  it('lets the coach in by their verified sign-in email', async () => {
    configure()
    booking()
    const pass = await joinCall('b1', coach)
    expect(pass.role).toBe('coach')
    expect(pass.otherName).toBe('Sam')
  })

  it('keeps a consultant out until they have signed the required documents, but not the member', async () => {
    configure()
    booking()
    unsigned = ['Consultant Guidelines']
    await expect(joinCall('b1', coach)).rejects.toMatchObject({ status: 403, code: 'SUPPORT_DOCUMENTS_UNSIGNED' })
    expect((await joinCall('b1', member)).role).toBe('member')
    unsigned = []
    expect((await joinCall('b1', coach)).role).toBe('coach')
  })

  it('refuses a stranger, an unverified coach email, and a different coach', async () => {
    configure()
    booking()
    await expect(joinCall('b1', { uid: 'x', email: 'x@example.com', emailVerified: true })).rejects.toMatchObject({ status: 404 })
    await expect(joinCall('b1', { ...coach, emailVerified: false })).rejects.toMatchObject({ status: 404 })
    await expect(joinCall('b1', { uid: 'y', email: 'othercoach@example.com', emailVerified: true })).rejects.toMatchObject({ status: 404 })
  })

  it('refuses calls that are too early, over, or not scheduled', async () => {
    configure()
    const later = Date.now() + 3 * HOUR
    booking({ startMs: later, endMs: later + HOUR / 2 })
    await expect(joinCall('b1', member)).rejects.toMatchObject({ code: 'SUPPORT_CALL_TOO_EARLY' })
    const past = Date.now() - 3 * HOUR
    booking({ startMs: past, endMs: past + HOUR / 2 })
    await expect(joinCall('b1', member)).rejects.toMatchObject({ code: 'SUPPORT_CALL_OVER' })
    booking({ status: 'canceled' })
    await expect(joinCall('b1', member)).rejects.toMatchObject({ code: 'SUPPORT_CALL_NOT_SCHEDULED' })
  })

  it('says calls are unavailable when LiveKit is not configured', async () => {
    booking()
    await expect(joinCall('b1', member)).rejects.toMatchObject({ status: 503 })
  })
})

describe('LiveKit webhook', () => {
  it('rejects a body with no valid signature', async () => {
    configure()
    await expect(parseLiveKitWebhook('{"event":"room_finished"}', null)).rejects.toThrow()
    await expect(parseLiveKitWebhook('{"event":"room_finished"}', 'not-a-jwt')).rejects.toThrow()
  })
})

describe('Deepgram transcript', () => {
  it('keeps the text, speakers and duration', () => {
    const transcript = transcriptFromDeepgram(
      'b1',
      {
        metadata: { duration: 1790.4, request_id: 'r1' },
        results: {
          channels: [{ alternatives: [{ transcript: 'Hi. Hello.' }] }],
          utterances: [
            { speaker: 0, start: 0.2, end: 0.6, transcript: 'Hi.' },
            { speaker: 1, start: 0.9, end: 1.4, transcript: 'Hello.' },
          ],
        },
      },
      42,
    )
    expect(transcript).toEqual({
      bookingId: 'b1',
      text: 'Hi. Hello.',
      utterances: [
        { speaker: 0, start: 0.2, end: 0.6, text: 'Hi.' },
        { speaker: 1, start: 0.9, end: 1.4, text: 'Hello.' },
      ],
      durationSeconds: 1790.4,
      createdAtMs: 42,
    })
  })

  it('copes with an empty response', () => {
    expect(transcriptFromDeepgram('b1', {}, 1)).toMatchObject({ text: '', utterances: [], durationSeconds: 0 })
  })
})
