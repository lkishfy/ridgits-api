import { randomUUID } from 'crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getAuthInstance, getDb } from '@/lib/firebase-admin'
import {
  cancelCalendlyEvent,
  createCalendlyInvitee,
  getCalendlyEventStart,
  getCalendlyInviteeEvent,
  listCalendlyAvailableTimes,
} from '@/lib/support/calendly'
import { getCoach, getCoachCalendlyToken, listCoaches, type SupportCoach } from '@/lib/support/coaches'
import {
  SUPPORT_AVAILABILITY_DAYS,
  SUPPORT_PRICE_CENTS,
  SUPPORT_SESSION_MINUTES,
  calendlyInviteeEmailOverride,
} from '@/lib/support/config'
import { addSupportCallCredits, spendSupportCallCredit } from '@/lib/support/credits'
import { notifyCoachOfBooking, resetReminder } from '@/lib/support/notifications'

/**
 * confirmed         on the coach's calendar
 * needs_reschedule  paid, but the event was canceled outside the app; the member picks a new time
 * completed/no_show outcome recorded by ops
 * canceled          canceled by ops
 * failed            the calendar step failed; the call credit was returned
 */
export type SupportBookingStatus = 'confirmed' | 'needs_reschedule' | 'completed' | 'no_show' | 'canceled' | 'failed'

export interface SupportBooking {
  id: string
  uid: string
  userEmail: string
  userName: string
  timezone: string
  coachId: string
  coachFirstName: string
  startTime: string
  endTime: string
  startMs: number
  endMs: number
  status: SupportBookingStatus
  failureReason: string | null
  /** True once a call credit has been returned to the member for this booking. */
  creditReturned: boolean
  amountCents: number
  calendlyEventUri: string | null
  calendlyInviteeUri: string | null
  rescheduleCount: number
  note: string | null
  /** Who has joined the call so far: 'member', 'coach'. */
  callJoined: string[]
  recordingState: string | null
  transcriptState: string | null
  createdAtMs: number
  updatedAtMs: number
}

const BOOKINGS = 'supportBookings'
const HOLDS = 'supportSlotHolds'
const SESSION_MS = SUPPORT_SESSION_MINUTES * 60 * 1000

function holdId(coachId: string, startMs: number): string {
  return `${coachId}__${startMs}`
}

function toBooking(id: string, data: Record<string, unknown>): SupportBooking {
  return {
    id,
    uid: String(data.uid ?? ''),
    userEmail: String(data.userEmail ?? ''),
    userName: String(data.userName ?? ''),
    timezone: String(data.timezone ?? 'UTC'),
    coachId: String(data.coachId ?? ''),
    coachFirstName: String(data.coachFirstName ?? ''),
    startTime: String(data.startTime ?? ''),
    endTime: String(data.endTime ?? ''),
    startMs: Number(data.startMs ?? 0),
    endMs: Number(data.endMs ?? 0),
    status: (data.status as SupportBookingStatus) ?? 'failed',
    failureReason: typeof data.failureReason === 'string' ? data.failureReason : null,
    creditReturned: data.creditReturned === true,
    amountCents: Number(data.amountCents ?? SUPPORT_PRICE_CENTS),
    calendlyEventUri: typeof data.calendlyEventUri === 'string' ? data.calendlyEventUri : null,
    calendlyInviteeUri: typeof data.calendlyInviteeUri === 'string' ? data.calendlyInviteeUri : null,
    rescheduleCount: Number(data.rescheduleCount ?? 0),
    note: typeof data.note === 'string' ? data.note : null,
    callJoined: Array.isArray(data.callJoined) ? (data.callJoined as string[]) : [],
    recordingState: typeof data.recordingState === 'string' ? data.recordingState : null,
    transcriptState: typeof data.transcriptState === 'string' ? data.transcriptState : null,
    createdAtMs: Number(data.createdAtMs ?? 0),
    updatedAtMs: Number(data.updatedAtMs ?? 0),
  }
}

/** What the iOS app is allowed to see about a booking. */
export function publicBooking(booking: SupportBooking) {
  return {
    id: booking.id,
    coachId: booking.coachId,
    coachFirstName: booking.coachFirstName,
    startTime: booking.startTime,
    endTime: booking.endTime,
    status: booking.status,
    failureReason: booking.failureReason,
    rescheduleCount: booking.rescheduleCount,
  }
}

async function patchBooking(id: string, changes: Record<string, unknown>): Promise<SupportBooking> {
  const ref = getDb().collection(BOOKINGS).doc(id)
  await ref.set({ ...changes, updatedAtMs: Date.now() }, { merge: true })
  const snapshot = await ref.get()
  return toBooking(id, snapshot.data() ?? {})
}

export async function getBooking(id: string): Promise<SupportBooking> {
  const snapshot = await getDb().collection(BOOKINGS).doc(id).get()
  if (!snapshot.exists) throw new ApiError('That booking was not found.', 404, 'SUPPORT_BOOKING_NOT_FOUND')
  return toBooking(id, snapshot.data() ?? {})
}

// MARK: Availability

const availabilityCache = new Map<string, { atMs: number; times: string[] }>()
const AVAILABILITY_CACHE_MS = 20_000

/** Start times that neither Calendly nor an in-flight Ridgits checkout has taken. */
export function openSlots(calendlyTimes: string[], heldStartMs: Set<number>, nowMs: number): string[] {
  const seen = new Set<number>()
  const open: string[] = []
  for (const time of calendlyTimes) {
    const ms = Date.parse(time)
    if (Number.isNaN(ms) || ms <= nowMs || heldStartMs.has(ms) || seen.has(ms)) continue
    seen.add(ms)
    open.push(new Date(ms).toISOString())
  }
  return open.sort()
}

async function activeHoldStarts(coachId: string, nowMs: number): Promise<Set<number>> {
  const snapshot = await getDb().collection(HOLDS).where('coachId', '==', coachId).get()
  const starts = new Set<number>()
  for (const doc of snapshot.docs) {
    const data = doc.data()
    if (Number(data.expiresAtMs ?? 0) > nowMs) starts.add(Number(data.startMs))
  }
  return starts
}

export async function getCoachAvailability(coach: SupportCoach, options: { fresh?: boolean } = {}): Promise<string[]> {
  if (!coach.calendly.connected || !coach.calendly.eventTypeUri) return []
  const nowMs = Date.now()
  const cached = availabilityCache.get(coach.id)
  let times: string[]
  if (!options.fresh && cached && nowMs - cached.atMs < AVAILABILITY_CACHE_MS) {
    times = cached.times
  } else {
    const token = await getCoachCalendlyToken(coach.id)
    times = await listCalendlyAvailableTimes(
      token,
      coach.calendly.eventTypeUri,
      new Date(nowMs + 60_000),
      new Date(nowMs + SUPPORT_AVAILABILITY_DAYS * 24 * 60 * 60 * 1000),
    )
    availabilityCache.set(coach.id, { atMs: nowMs, times })
  }
  return openSlots(times, await activeHoldStarts(coach.id, nowMs), nowMs)
}

/** Whether members see this coach: switched on by ops and connected to a calendar they can be booked into. */
export function isBookableCoach(coach: Pick<SupportCoach, 'active' | 'calendly'>): boolean {
  return coach.active && coach.calendly.connected
}

/** Coaches as the app shows them, each with open start times. A coach whose calendar fails to load shows no times. */
export async function listCoachesWithAvailability() {
  const coaches = (await listCoaches()).filter(isBookableCoach)
  return Promise.all(
    coaches.map(async (coach) => {
      let slots: string[] = []
      try {
        slots = await getCoachAvailability(coach)
      } catch (error) {
        console.error('[support] availability failed for', coach.id, error)
      }
      return {
        id: coach.id,
        firstName: coach.firstName,
        bio: coach.bio,
        avatarBackgroundHex: coach.avatarBackgroundHex,
        avatarForegroundHex: coach.avatarForegroundHex,
        photoUrl: coach.photoUrl,
        slots,
      }
    }),
  )
}

// MARK: Holds

async function takeHold(coachId: string, startMs: number, bookingId: string, expiresAtMs: number): Promise<void> {
  const db = getDb()
  const ref = db.collection(HOLDS).doc(holdId(coachId, startMs))
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    const data = snapshot.data()
    if (snapshot.exists && data?.bookingId !== bookingId && Number(data?.expiresAtMs ?? 0) > Date.now()) {
      throw new ApiError('That time was just taken. Pick another time.', 409, 'SUPPORT_SLOT_TAKEN')
    }
    tx.set(ref, { coachId, startMs, bookingId, expiresAtMs })
  })
}

async function releaseHold(coachId: string, startMs: number, bookingId: string): Promise<void> {
  const ref = getDb().collection(HOLDS).doc(holdId(coachId, startMs))
  const snapshot = await ref.get()
  if (snapshot.exists && snapshot.data()?.bookingId === bookingId) await ref.delete()
}

async function requireOpenSlot(coach: SupportCoach, startTime: string): Promise<number> {
  const startMs = Date.parse(startTime)
  if (Number.isNaN(startMs)) throw new ApiError('Pick a valid time.', 400, 'SUPPORT_INVALID_TIME')
  if (!coach.active || !coach.calendly.connected) {
    throw new ApiError('This coach is not taking bookings yet.', 409, 'SUPPORT_COACH_NOT_CONNECTED')
  }
  const open = await getCoachAvailability(coach, { fresh: true })
  if (!open.includes(new Date(startMs).toISOString())) {
    throw new ApiError('That time is no longer available. Pick another time.', 409, 'SUPPORT_SLOT_TAKEN')
  }
  return startMs
}

// MARK: Booking

/**
 * Books a call by spending one call credit (bought through Apple in-app purchase). The credit
 * is taken first and given straight back if the calendar step fails, so a member never loses
 * a credit for a call that was not booked.
 */
export async function createBooking(
  user: { uid: string; email: string | null },
  input: { coachId: string; startTime: string; timezone: string; acknowledgedNotTherapy?: boolean },
): Promise<SupportBooking> {
  if (!user.email) {
    throw new ApiError('Add an email address to your account before booking a call.', 400, 'SUPPORT_EMAIL_REQUIRED')
  }
  const coach = await getCoach(input.coachId)
  const startMs = await requireOpenSlot(coach, input.startTime)
  const endMs = startMs + SESSION_MS
  const id = randomUUID()
  const nowMs = Date.now()

  let userName = 'Ridgits member'
  try {
    userName = (await getAuthInstance().getUser(user.uid)).displayName?.trim() || userName
  } catch {
    // The display name is optional; the booking can go ahead without it.
  }

  await takeHold(coach.id, startMs, id, endMs)
  try {
    await spendSupportCallCredit(user.uid)
  } catch (error) {
    await releaseHold(coach.id, startMs, id)
    throw error
  }

  const base = {
    uid: user.uid,
    userEmail: user.email,
    userName,
    timezone: input.timezone,
    coachId: coach.id,
    coachFirstName: coach.firstName,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    startMs,
    endMs,
    amountCents: SUPPORT_PRICE_CENTS,
    rescheduleCount: 0,
    notTherapyAcknowledgedAtMs: input.acknowledgedNotTherapy ? nowMs : null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  }

  try {
    const token = await getCoachCalendlyToken(coach.id)
    const calendly = await createCalendlyInvitee(token, {
      eventTypeUri: coach.calendly.eventTypeUri!,
      startTime: base.startTime,
      name: userName,
      email: calendlyInviteeEmailOverride() ?? user.email,
      timezone: input.timezone,
    })
    await getDb().collection(BOOKINGS).doc(id).set({
      ...base,
      status: 'confirmed',
      calendlyEventUri: calendly.eventUri,
      calendlyInviteeUri: calendly.inviteeUri,
    })
    const booking = await getBooking(id)
    await notifyCoachOfBooking(booking, 'booked')
    return booking
  } catch (error) {
    console.error('[support] calendar booking failed', id, error)
    await addSupportCallCredits(user.uid, 1)
    await releaseHold(coach.id, startMs, id)
    await getDb().collection(BOOKINGS).doc(id).set({
      ...base,
      status: 'failed',
      failureReason: 'calendar_error',
      creditReturned: true,
    })
    throw new ApiError(
      'That time could not be booked. Your call credit is still available, so pick another time.',
      409,
      'SUPPORT_SLOT_TAKEN',
    )
  }
}

// MARK: Reschedule

/** Moves a paid call to another open time with the same coach. No charge and no refund. */
export async function rescheduleBooking(
  booking: SupportBooking,
  newStartTime: string,
  actor: 'member' | 'ops',
): Promise<SupportBooking> {
  if (booking.status !== 'confirmed' && booking.status !== 'needs_reschedule') {
    throw new ApiError('This call cannot be rescheduled.', 409, 'SUPPORT_NOT_RESCHEDULABLE')
  }
  if (actor === 'member' && booking.status === 'confirmed' && booking.startMs <= Date.now()) {
    throw new ApiError('This call has already started, so it can no longer be moved.', 409, 'SUPPORT_CALL_STARTED')
  }
  const coach = await getCoach(booking.coachId)
  const startMs = await requireOpenSlot(coach, newStartTime)
  const endMs = startMs + SESSION_MS
  const token = await getCoachCalendlyToken(coach.id)

  await takeHold(coach.id, startMs, booking.id, endMs)
  let calendly: Awaited<ReturnType<typeof createCalendlyInvitee>>
  try {
    calendly = await createCalendlyInvitee(token, {
      eventTypeUri: coach.calendly.eventTypeUri!,
      startTime: new Date(startMs).toISOString(),
      name: booking.userName,
      email: calendlyInviteeEmailOverride() ?? booking.userEmail,
      timezone: booking.timezone,
    })
  } catch (error) {
    await releaseHold(coach.id, startMs, booking.id)
    console.error('[support] reschedule failed', booking.id, error)
    throw new ApiError('That time is no longer available. Your call has not moved.', 409, 'SUPPORT_SLOT_TAKEN')
  }

  // Point the booking at the new event first, so the cancellation webhook for the old
  // event no longer matches it.
  const moved = await patchBooking(booking.id, {
    status: 'confirmed',
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    startMs,
    endMs,
    calendlyEventUri: calendly.eventUri,
    calendlyInviteeUri: calendly.inviteeUri,
    rescheduleCount: booking.rescheduleCount + 1,
    history: FieldValue.arrayUnion({ atMs: Date.now(), actor, action: 'rescheduled', from: booking.startTime }),
  })

  if (booking.calendlyEventUri && booking.status === 'confirmed') {
    try {
      await cancelCalendlyEvent(token, booking.calendlyEventUri, 'Rescheduled in the Ridgits app')
    } catch (error) {
      console.error('[support] could not cancel the old calendar event', booking.id, error)
    }
  }
  if (booking.startMs !== startMs) await releaseHold(coach.id, booking.startMs, booking.id)
  await resetReminder(booking.id)
  if (actor === 'member') await notifyCoachOfBooking(moved, 'moved')
  return moved
}

// MARK: Calendly webhook

/**
 * A coach (or the member, through Calendly's own email) canceled or moved the event outside
 * the app. The call is already paid and is not refunded, so the member is asked to pick a new time.
 */
export async function handleCalendlyInviteeCanceled(payload: Record<string, unknown>): Promise<string> {
  const scheduled = (payload.scheduled_event ?? {}) as Record<string, unknown>
  const eventUri = typeof scheduled.uri === 'string' ? scheduled.uri : typeof payload.event === 'string' ? payload.event : null
  if (!eventUri) return 'ignored: no event'

  const snapshot = await getDb().collection(BOOKINGS).where('calendlyEventUri', '==', eventUri).limit(1).get()
  const doc = snapshot.docs[0]
  if (!doc) return 'ignored: not a Ridgits booking'
  const booking = toBooking(doc.id, doc.data())
  if (booking.status !== 'confirmed') return `ignored: booking is ${booking.status}`

  const newInvitee = typeof payload.new_invitee === 'string' ? payload.new_invitee : null
  if (payload.rescheduled === true && newInvitee) {
    try {
      const token = await getCoachCalendlyToken(booking.coachId)
      const newEventUri = await getCalendlyInviteeEvent(token, newInvitee)
      const startMs = Date.parse(await getCalendlyEventStart(token, newEventUri))
      await takeHold(booking.coachId, startMs, booking.id, startMs + SESSION_MS)
      await patchBooking(booking.id, {
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(startMs + SESSION_MS).toISOString(),
        startMs,
        endMs: startMs + SESSION_MS,
        calendlyEventUri: newEventUri,
        calendlyInviteeUri: newInvitee,
        rescheduleCount: booking.rescheduleCount + 1,
        history: FieldValue.arrayUnion({ atMs: Date.now(), actor: 'calendly', action: 'rescheduled', from: booking.startTime }),
      })
      if (startMs !== booking.startMs) await releaseHold(booking.coachId, booking.startMs, booking.id)
      return 'rescheduled'
    } catch (error) {
      console.error('[support] could not follow a Calendly reschedule', booking.id, error)
    }
  }

  const cancellation = (payload.cancellation ?? {}) as Record<string, unknown>
  await releaseHold(booking.coachId, booking.startMs, booking.id)
  await patchBooking(booking.id, {
    status: 'needs_reschedule',
    calendlyEventUri: null,
    calendlyInviteeUri: null,
    history: FieldValue.arrayUnion({
      atMs: Date.now(),
      actor: typeof cancellation.canceler_type === 'string' ? cancellation.canceler_type : 'calendly',
      action: 'canceled_in_calendly',
      from: booking.startTime,
    }),
  })
  return 'needs_reschedule'
}

// MARK: Lists and ops actions

export async function listBookingsForUser(uid: string): Promise<SupportBooking[]> {
  const snapshot = await getDb().collection(BOOKINGS).where('uid', '==', uid).get()
  const cutoff = Date.now() - 60 * 60 * 1000
  return snapshot.docs
    .map((doc) => toBooking(doc.id, doc.data()))
    .filter(
      (booking) =>
        booking.status === 'needs_reschedule' || (booking.status === 'confirmed' && booking.endMs > cutoff),
    )
    .sort((a, b) => a.startMs - b.startMs)
}

/** A member's finished calls, newest first, for their call history. */
export async function listPastBookingsForUser(uid: string, limit = 30): Promise<SupportBooking[]> {
  const snapshot = await getDb().collection(BOOKINGS).where('uid', '==', uid).get()
  return snapshot.docs
    .map((doc) => toBooking(doc.id, doc.data()))
    .filter((booking) => booking.status === 'completed')
    .sort((a, b) => b.startMs - a.startMs)
    .slice(0, limit)
}

/** Whether a call's transcript is ready, pending, or unavailable. */
export function transcriptAvailability(booking: Pick<SupportBooking, 'transcriptState' | 'recordingState'>): 'ready' | 'pending' | 'unavailable' {
  const state = booking.transcriptState
  if (state === 'ready') return 'ready'
  return state === 'transcribing' || booking.recordingState === 'recording' || booking.recordingState === 'saved' ? 'pending' : 'unavailable'
}

/** What a member sees for a finished call. Transcripts are for consultants only, so none is mentioned. */
export function publicPastBooking(booking: SupportBooking) {
  return {
    id: booking.id,
    coachId: booking.coachId,
    coachFirstName: booking.coachFirstName,
    startTime: booking.startTime,
    endTime: booking.endTime,
  }
}

/** What a consultant sees for one of their own finished calls. */
export function coachPastBooking(booking: SupportBooking) {
  return {
    id: booking.id,
    memberName: booking.userName,
    startTime: booking.startTime,
    endTime: booking.endTime,
    transcript: transcriptAvailability(booking),
  }
}

/** Only the consultant who took a call may read its transcript in the app. */
export function coachMayReadTranscript(booking: Pick<SupportBooking, 'coachId'>, coachId: string | null | undefined): boolean {
  return Boolean(coachId) && booking.coachId === coachId
}

/** A consultant's finished calls, newest first. */
export async function listPastBookingsForCoach(coachId: string, limit = 30): Promise<SupportBooking[]> {
  const snapshot = await getDb().collection(BOOKINGS).where('coachId', '==', coachId).get()
  return snapshot.docs
    .map((doc) => toBooking(doc.id, doc.data()))
    .filter((booking) => booking.status === 'completed')
    .sort((a, b) => b.startMs - a.startMs)
    .slice(0, limit)
}

export async function listAllBookings(limit = 300): Promise<SupportBooking[]> {
  const snapshot = await getDb().collection(BOOKINGS).orderBy('startMs', 'desc').limit(limit).get()
  return snapshot.docs.map((doc) => toBooking(doc.id, doc.data()))
}

/** Upcoming calls for a coach signed in with their own Ridgits account. */
export async function listBookingsForCoach(coachId: string): Promise<SupportBooking[]> {
  const snapshot = await getDb().collection(BOOKINGS).where('coachId', '==', coachId).get()
  const cutoff = Date.now() - 60 * 60 * 1000
  return snapshot.docs
    .map((doc) => toBooking(doc.id, doc.data()))
    .filter((booking) => booking.status === 'confirmed' && booking.endMs > cutoff)
    .sort((a, b) => a.startMs - b.startMs)
}

/**
 * Ops cancels a call. With `returnCredit` the member gets their call credit back and can book
 * again with any coach. Money is never moved here; Apple handles any refund itself.
 */
export async function opsCancelBooking(id: string, reason: string, returnCredit: boolean): Promise<SupportBooking> {
  const booking = await getBooking(id)
  if (booking.status === 'canceled' || booking.status === 'failed') return booking

  if (booking.calendlyEventUri && booking.status === 'confirmed') {
    try {
      await cancelCalendlyEvent(await getCoachCalendlyToken(booking.coachId), booking.calendlyEventUri, reason || 'Canceled by Ridgits')
    } catch (error) {
      console.error('[support] could not cancel the calendar event', id, error)
    }
  }
  await releaseHold(booking.coachId, booking.startMs, id)
  const giveBack = returnCredit && !booking.creditReturned
  if (giveBack) await addSupportCallCredits(booking.uid, 1)
  return patchBooking(id, {
    status: 'canceled',
    calendlyEventUri: null,
    note: reason || null,
    creditReturned: booking.creditReturned || giveBack,
    history: FieldValue.arrayUnion({
      atMs: Date.now(),
      actor: 'ops',
      action: giveBack ? 'canceled_credit_returned' : 'canceled',
      from: booking.startTime,
    }),
  })
}

export async function opsSetOutcome(id: string, outcome: 'completed' | 'no_show' | 'confirmed'): Promise<SupportBooking> {
  const booking = await getBooking(id)
  if (!['confirmed', 'completed', 'no_show'].includes(booking.status)) {
    throw new ApiError(`A booking that is ${booking.status} cannot be marked ${outcome}.`, 409, 'SUPPORT_INVALID_STATE')
  }
  return patchBooking(id, {
    status: outcome,
    history: FieldValue.arrayUnion({ atMs: Date.now(), actor: 'ops', action: outcome, from: booking.startTime }),
  })
}

/** Ops lets a member pick a new time for free (for example after a no-show the coach forgives). */
export async function opsAllowReschedule(id: string): Promise<SupportBooking> {
  const booking = await getBooking(id)
  if (booking.creditReturned || !['confirmed', 'completed', 'no_show'].includes(booking.status)) {
    throw new ApiError('Only a paid call can be reopened for rescheduling.', 409, 'SUPPORT_INVALID_STATE')
  }
  if (booking.calendlyEventUri && booking.status === 'confirmed') {
    try {
      await cancelCalendlyEvent(await getCoachCalendlyToken(booking.coachId), booking.calendlyEventUri, 'Reopened for rescheduling')
    } catch (error) {
      console.error('[support] could not cancel the calendar event', id, error)
    }
  }
  await releaseHold(booking.coachId, booking.startMs, id)
  return patchBooking(id, {
    status: 'needs_reschedule',
    calendlyEventUri: null,
    calendlyInviteeUri: null,
    history: FieldValue.arrayUnion({ atMs: Date.now(), actor: 'ops', action: 'reopened', from: booking.startTime }),
  })
}
