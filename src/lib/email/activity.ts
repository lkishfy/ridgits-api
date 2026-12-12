import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { getAuthInstance, getDb } from '@/lib/firebase-admin'
import { getNotificationPreferences } from '@/lib/push-notifications'
import { renderActivityEmail, type ActivityPerson } from '@/lib/email/activity-template'
import { sendEmail } from '@/lib/email/send'
import { unsubscribeUrl } from '@/lib/email/unsubscribe'

const HOUR_MS = 60 * 60 * 1000
/** At most one activity email per member in this window. */
export const EMAIL_MIN_GAP_MS = 24 * HOUR_MS
/** Someone who opened the app this recently has seen their activity; no email. */
export const RECENTLY_ACTIVE_MS = 24 * HOUR_MS
/** Activity older than this is dropped instead of being emailed late. */
export const PENDING_MAX_AGE_MS = 14 * 24 * HOUR_MS
/** The same person trying the same member's missing quiz is counted once in this window. */
const QUIZ_INTEREST_REPEAT_MS = 7 * 24 * HOUR_MS
const MAX_PENDING_PER_KIND = 20

export type ActivityKind = 'poke' | 'quiz_attempt'
export type PendingItem = { fromUserId: string; name: string; at: number }
type PendingDoc = {
  pokes?: PendingItem[]
  quizAttempts?: PendingItem[]
  pendingCount?: number
  lastSentAt?: Timestamp | null
}

const COLLECTION = 'emailActivity'

export type SendDecision =
  | { send: true }
  | { send: false; reason: 'nothing_pending' | 'unsubscribed' | 'no_email' | 'relay_email' | 'too_soon' | 'recently_active' }

/** The rules for whether an activity email goes out now. Pure, so it is tested directly. */
export function decideActivityEmail(input: {
  now: number
  pendingCount: number
  emailEnabled: boolean
  email: string | null
  emailVerified: boolean
  allowAppleRelay: boolean
  lastSentAt: number | null
  lastActiveAt: number | null
}): SendDecision {
  if (input.pendingCount <= 0) return { send: false, reason: 'nothing_pending' }
  if (!input.emailEnabled) return { send: false, reason: 'unsubscribed' }
  if (!input.email || !input.emailVerified) return { send: false, reason: 'no_email' }
  // Apple "Hide My Email" addresses only deliver from a sender registered with Apple.
  if (!input.allowAppleRelay && input.email.toLowerCase().endsWith('@privaterelay.appleid.com')) {
    return { send: false, reason: 'relay_email' }
  }
  if (input.lastSentAt !== null && input.now - input.lastSentAt < EMAIL_MIN_GAP_MS) {
    return { send: false, reason: 'too_soon' }
  }
  if (input.lastActiveAt !== null && input.now - input.lastActiveAt < RECENTLY_ACTIVE_MS) {
    return { send: false, reason: 'recently_active' }
  }
  return { send: true }
}

/** Newest first, one entry per person, nothing older than the cut-off. */
export function tidyPending(items: PendingItem[], now: number): PendingItem[] {
  const seen = new Set<string>()
  return [...items]
    .filter((item) => now - item.at <= PENDING_MAX_AGE_MS)
    .sort((a, b) => b.at - a.at)
    .filter((item) => (seen.has(item.fromUserId) ? false : (seen.add(item.fromUserId), true)))
    .slice(0, MAX_PENDING_PER_KIND)
}

/** Drops activity from before the member last opened the app. */
export function unseenSince(items: PendingItem[], lastActiveAt: number | null): PendingItem[] {
  if (lastActiveAt === null) return items
  return items.filter((item) => item.at > lastActiveAt)
}

/** The mailing address in every email's footer. */
export function emailPostalAddress(): string {
  return process.env.RIDGITS_EMAIL_POSTAL_ADDRESS?.trim() || 'Ridgits, 93 19th St, Brooklyn, NY'
}

function appOpenUrl(): string {
  return process.env.RIDGITS_APP_OPEN_URL?.trim() || 'https://ridgits.com'
}

async function lastActiveAt(uid: string): Promise<number | null> {
  const snap = await getDb().collection('users').doc(uid).collection('devices').get()
  let latest: number | null = null
  for (const doc of snap.docs) {
    const value = doc.data().lastActiveAt
    const millis = value instanceof Timestamp ? value.toMillis() : null
    if (millis !== null && (latest === null || millis > latest)) latest = millis
  }
  return latest
}

async function people(items: PendingItem[]): Promise<ActivityPerson[]> {
  if (items.length === 0) return []
  const db = getDb()
  const snaps = await db.getAll(...items.map((item) => db.collection('publicProfiles').doc(item.fromUserId)))
  return items.map((item, index) => {
    const data = snaps[index]?.data() ?? {}
    const image = typeof data.image === 'string' ? data.image.trim() : ''
    const name = String(data.name ?? item.name ?? '').trim().split(/\s+/)[0] || 'Someone'
    return { name, imageUrl: image || null }
  })
}

/** Records one piece of activity for a member, then emails them if the rules allow it now. */
export async function recordEmailActivity(input: {
  toUserId: string
  fromUserId: string
  fromName: string
  kind: ActivityKind
}): Promise<void> {
  try {
    const ref = getDb().collection(COLLECTION).doc(input.toUserId)
    const now = Date.now()
    await getDb().runTransaction(async (tx) => {
      const data = ((await tx.get(ref)).data() ?? {}) as PendingDoc
      const item: PendingItem = { fromUserId: input.fromUserId, name: input.fromName, at: now }
      const pokes = tidyPending([...(data.pokes ?? []), ...(input.kind === 'poke' ? [item] : [])], now)
      const quizAttempts = tidyPending(
        [...(data.quizAttempts ?? []), ...(input.kind === 'quiz_attempt' ? [item] : [])],
        now,
      )
      tx.set(
        ref,
        { pokes, quizAttempts, pendingCount: pokes.length + quizAttempts.length, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      )
    })
    await sendPendingActivityEmail(input.toUserId)
  } catch (error) {
    // Email is a courtesy on top of the poke or quiz attempt; it never fails the request.
    console.error('[email/activity] record failed', input.toUserId, error instanceof Error ? error.message : error)
  }
}

/** Sends a member's pending activity as one email, if the rules allow it now. */
export async function sendPendingActivityEmail(uid: string): Promise<{ sent: boolean; reason?: string }> {
  const db = getDb()
  const ref = db.collection(COLLECTION).doc(uid)
  const now = Date.now()
  const data = ((await ref.get()).data() ?? {}) as PendingDoc

  const [prefs, user, active] = await Promise.all([
    getNotificationPreferences(uid),
    getAuthInstance().getUser(uid).catch(() => null),
    lastActiveAt(uid),
  ])

  // Anything that happened before the member last opened the app has been seen there.
  const pokes = unseenSince(tidyPending(data.pokes ?? [], now), active)
  const quizAttempts = unseenSince(tidyPending(data.quizAttempts ?? [], now), active)

  const decision = decideActivityEmail({
    now,
    pendingCount: pokes.length + quizAttempts.length,
    emailEnabled: prefs.emailActivity !== false,
    email: user?.email ?? null,
    emailVerified: user?.emailVerified === true,
    allowAppleRelay: process.env.RIDGITS_EMAIL_ALLOW_APPLE_RELAY === 'true',
    lastSentAt: data.lastSentAt instanceof Timestamp ? data.lastSentAt.toMillis() : null,
    lastActiveAt: active,
  })
  if (!decision.send) {
    if (decision.reason === 'nothing_pending' || decision.reason === 'unsubscribed') {
      await ref.set({ pokes: [], quizAttempts: [], pendingCount: 0 }, { merge: true })
    } else {
      // Kept for the hourly job: it goes out once the gap has passed and they are still away.
      await ref.set({ pokes, quizAttempts, pendingCount: pokes.length + quizAttempts.length }, { merge: true })
    }
    return { sent: false, reason: decision.reason }
  }

  // A member who has made a Ridgit since the attempt has nothing to be told about it.
  const hasRidgit = quizAttempts.length
    ? !(await db.collection('ridgits').where('userId', '==', uid).limit(1).get()).empty
    : false
  const attemptsToShow = hasRidgit ? [] : quizAttempts
  if (pokes.length + attemptsToShow.length === 0) {
    await ref.set({ pokes: [], quizAttempts: [], pendingCount: 0 }, { merge: true })
    return { sent: false, reason: 'nothing_pending' }
  }

  const [pokePeople, attemptPeople, profile] = await Promise.all([
    people(pokes),
    people(attemptsToShow),
    db.collection('publicProfiles').doc(uid).get(),
  ])
  const firstName = String(profile.data()?.name ?? '').trim().split(/\s+/)[0] || null
  const link = unsubscribeUrl(uid)
  const rendered = renderActivityEmail({
    firstName,
    pokes: pokePeople,
    quizAttempts: attemptPeople,
    openUrl: appOpenUrl(),
    unsubscribeUrl: link,
    postalAddress: emailPostalAddress(),
  })

  const result = await sendEmail({ to: user!.email!, unsubscribeUrl: link, ...rendered })
  if (!result.sent) return { sent: false, reason: result.reason }

  await ref.set(
    { pokes: [], quizAttempts: [], pendingCount: 0, lastSentAt: Timestamp.fromMillis(now) },
    { merge: true },
  )
  await db.collection('notificationEvents').add({
    userId: uid,
    type: 'activity_email',
    category: 'email',
    title: rendered.subject,
    pokeCount: pokePeople.length,
    quizAttemptCount: attemptPeople.length,
    emailId: result.id,
    createdAt: FieldValue.serverTimestamp(),
  })
  return { sent: true }
}

/** Hourly: activity that arrived while a member was inside the 24-hour gap goes out once it ends. */
export async function sendDueActivityEmails(): Promise<number> {
  const snap = await getDb().collection(COLLECTION).where('pendingCount', '>', 0).limit(200).get()
  let sent = 0
  for (const doc of snap.docs) {
    try {
      if ((await sendPendingActivityEmail(doc.id)).sent) sent++
    } catch (error) {
      console.error('[email/activity] due send failed', doc.id, error instanceof Error ? error.message : error)
    }
  }
  return sent
}

/**
 * Someone tried to take a member's quiz and the member has none. Counted once per pair per week,
 * and only when the member really has no Ridgit.
 */
export async function recordQuizInterest(fromUserId: string, toUserId: string): Promise<{ recorded: boolean }> {
  if (fromUserId === toUserId) return { recorded: false }
  const db = getDb()
  const [target, ridgits] = await Promise.all([
    db.collection('publicProfiles').doc(toUserId).get(),
    db.collection('ridgits').where('userId', '==', toUserId).limit(1).get(),
  ])
  if (!target.exists || !ridgits.empty) return { recorded: false }

  const pairRef = db.collection('quizInterest').doc(`${fromUserId}_${toUserId}`)
  const now = Date.now()
  const fresh = await db.runTransaction(async (tx) => {
    const last = (await tx.get(pairRef)).data()?.createdAt
    if (last instanceof Timestamp && now - last.toMillis() < QUIZ_INTEREST_REPEAT_MS) return false
    tx.set(pairRef, { fromUserId, toUserId, createdAt: Timestamp.fromMillis(now) })
    return true
  })
  if (!fresh) return { recorded: false }

  const sender = await db.collection('publicProfiles').doc(fromUserId).get()
  const fromName = String(sender.data()?.name ?? '').trim() || 'Someone'
  await recordEmailActivity({ toUserId, fromUserId, fromName, kind: 'quiz_attempt' })
  return { recorded: true }
}
