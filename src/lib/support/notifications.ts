import { FieldValue } from 'firebase-admin/firestore'
import { getAuthInstance, getDb } from '@/lib/firebase-admin'
import { sendEngagementPush } from '@/lib/push-notifications'
import type { SupportBooking } from '@/lib/support/bookings'
import { getCoach } from '@/lib/support/coaches'

/**
 * Push notifications for calls. Every one opens the Support tab. They are service messages
 * about a call the person booked or is hosting, so they follow the main push switch only.
 */

const BOOKINGS = 'supportBookings'
const REMINDER_WINDOW_MS = 65 * 60 * 1000

type Role = 'member' | 'coach'

/** The coach's own Ridgits account, found by the sign-in email on their coach record. */
async function coachUid(coachId: string): Promise<string | null> {
  try {
    const coach = await getCoach(coachId)
    if (!coach.coachEmail) return null
    return (await getAuthInstance().getUserByEmail(coach.coachEmail)).uid
  } catch {
    return null
  }
}

async function push(userId: string, type: 'support_call' | 'support_call_reminder' | 'support_call_booked', title: string, body: string, bookingId: string) {
  try {
    await sendEngagementPush({
      userId,
      category: 'supportCalls',
      type,
      title,
      body,
      data: { route: 'support', bookingId },
      collapseKey: `support-${bookingId}`,
    })
  } catch (error) {
    console.error('[support/notifications] push failed', type, bookingId, error)
  }
}

/** Marks a notification as sent for this booking; false when it was already sent. */
async function claim(bookingId: string, key: string): Promise<boolean> {
  const db = getDb()
  const ref = db.collection(BOOKINGS).doc(bookingId)
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data()
    if (!data || (data.notified as Record<string, unknown> | undefined)?.[key]) return false
    tx.update(ref, { [`notified.${key}`]: Date.now() })
    return true
  })
}

/** Wording for the person who has not joined yet, when the other one is already on the call. */
export function waitingMessage(joined: Role, booking: Pick<SupportBooking, 'coachFirstName' | 'userName'>) {
  return joined === 'coach'
    ? { title: `${booking.coachFirstName} is ready for your call`, body: 'Tap to join your Situationship Support call.' }
    : { title: `${booking.userName} is waiting on your call`, body: 'Tap to start the call.' }
}

/** Someone joined the call. If the other person is not there yet, tell them. Once per side. */
export async function notifyOtherSideOfJoin(bookingId: string, joined: Role): Promise<void> {
  const snapshot = await getDb().collection(BOOKINGS).doc(bookingId).get()
  const data = snapshot.data()
  if (!data) return
  const other: Role = joined === 'coach' ? 'member' : 'coach'
  const alreadyThere = Array.isArray(data.callJoined) && (data.callJoined as string[]).includes(other)
  if (alreadyThere || !(await claim(bookingId, `${other}Waiting`))) return

  const userId = other === 'member' ? String(data.uid) : await coachUid(String(data.coachId))
  if (!userId) return
  const message = waitingMessage(joined, { coachFirstName: String(data.coachFirstName), userName: String(data.userName) })
  await push(userId, 'support_call', message.title, message.body, bookingId)
}

/** Tells the coach a member booked (or moved) a call with them. */
export async function notifyCoachOfBooking(booking: SupportBooking, change: 'booked' | 'moved'): Promise<void> {
  const userId = await coachUid(booking.coachId)
  if (!userId) return
  await push(
    userId,
    'support_call_booked',
    change === 'booked' ? `New call booked with ${booking.userName}` : `${booking.userName} moved their call`,
    'Open Ridgits to see your call schedule.',
    booking.id,
  )
}

/** True when a call starts soon enough to remind about, and has not started yet. */
export function reminderDue(startMs: number, nowMs: number): boolean {
  return startMs > nowMs && startMs - nowMs <= REMINDER_WINDOW_MS
}

/** "6:30 PM" in the member's own timezone, falling back to UTC wording if the zone is unknown. */
export function startTimeLabel(startMs: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(startMs)
  } catch {
    return `${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(startMs)} UTC`
  }
}

/** Run from the hourly job: reminds both people about calls starting within the next hour. */
export async function sendSupportCallReminders(nowMs: number = Date.now()): Promise<{ reminded: number }> {
  const snapshot = await getDb().collection(BOOKINGS).where('status', '==', 'confirmed').get()
  let reminded = 0
  for (const doc of snapshot.docs) {
    const data = doc.data()
    const startMs = Number(data.startMs ?? 0)
    if (!reminderDue(startMs, nowMs) || !(await claim(doc.id, 'reminder'))) continue
    reminded += 1
    await push(
      String(data.uid),
      'support_call_reminder',
      `Your call with ${data.coachFirstName} starts at ${startTimeLabel(startMs, String(data.timezone ?? 'UTC'))}`,
      'Open Ridgits and tap Join call when it is time.',
      doc.id,
    )
    const coach = await coachUid(String(data.coachId))
    if (coach) {
      await push(coach, 'support_call_reminder', `Your call with ${data.userName} starts within the hour`, 'Open Ridgits to start the call.', doc.id)
    }
  }
  return { reminded }
}

/** Clears the reminder mark when a call moves, so the new time gets its own reminder. */
export async function resetReminder(bookingId: string): Promise<void> {
  await getDb().collection(BOOKINGS).doc(bookingId).update({ 'notified.reminder': FieldValue.delete() })
}
