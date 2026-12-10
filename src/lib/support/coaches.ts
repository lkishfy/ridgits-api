import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getDb } from '@/lib/firebase-admin'
import { decryptSecret, encryptSecret } from '@/lib/support/secrets'

export interface SupportCoach {
  id: string
  firstName: string
  bio: string
  avatarBackgroundHex: string
  avatarForegroundHex: string
  /** The coach's own photo for their card, set by the coach in the app. Null shows their initial. */
  photoUrl: string | null
  /** Shown in the app only when true. */
  active: boolean
  order: number
  /** The coach's own Ridgits sign-in email. Used to recognise them as a consultant in the app. */
  coachEmail: string | null
  calendly: {
    connected: boolean
    userUri: string | null
    organization: string | null
    accountEmail: string | null
    eventTypeUri: string | null
    eventTypeName: string | null
    webhookRegistered: boolean
  }
}

const COACHES = 'supportCoaches'
const COACH_SECRETS = 'supportCoachSecrets'

/** Built-in coaches. A Firestore document with the same id overrides any of these fields. */
const DEFAULT_COACHES: Array<Pick<SupportCoach, 'id' | 'firstName' | 'bio' | 'avatarBackgroundHex' | 'avatarForegroundHex' | 'order'>> = [
  {
    id: 'tanya',
    firstName: 'Tanya',
    bio: 'Tanya has been married for six years and specializes in serious relationships. Book a call when you want something that lasts: working out whether this person is ready to commit, how to ask for more without pushing them away, and what a healthy long-term relationship looks like day to day.',
    avatarBackgroundHex: '#D8EDDF',
    avatarForegroundHex: '#1B4332',
    order: 1,
  },
  {
    id: 'jillian',
    firstName: 'Jillian',
    bio: "Jillian is the call to book when you're in the in-between: you're seeing someone, it isn't defined, and you can't tell where you stand. Bring the texts, the mixed signals and the questions you can't ask your friends, and leave with a clear next step.",
    avatarBackgroundHex: '#FDE8D8',
    avatarForegroundHex: '#9A3412',
    order: 2,
  },
]

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function toCoach(id: string, data: Record<string, unknown>): SupportCoach {
  const fallback = DEFAULT_COACHES.find((coach) => coach.id === id)
  const calendly = (data.calendly ?? {}) as Record<string, unknown>
  const eventTypeUri = str(calendly.eventTypeUri)
  return {
    id,
    firstName: str(data.firstName) ?? fallback?.firstName ?? id,
    bio: typeof data.bio === 'string' ? data.bio : (fallback?.bio ?? ''),
    avatarBackgroundHex: str(data.avatarBackgroundHex) ?? fallback?.avatarBackgroundHex ?? '#E5E5E5',
    avatarForegroundHex: str(data.avatarForegroundHex) ?? fallback?.avatarForegroundHex ?? '#0A0A0A',
    photoUrl: str(data.photoUrl),
    active: typeof data.active === 'boolean' ? data.active : true,
    order: typeof data.order === 'number' ? data.order : (fallback?.order ?? 100),
    coachEmail: str(data.coachEmail)?.toLowerCase() ?? null,
    calendly: {
      connected: calendly.connected === true && Boolean(eventTypeUri),
      userUri: str(calendly.userUri),
      organization: str(calendly.organization),
      accountEmail: str(calendly.accountEmail),
      eventTypeUri,
      eventTypeName: str(calendly.eventTypeName),
      webhookRegistered: calendly.webhookRegistered === true,
    },
  }
}

export async function listCoaches(): Promise<SupportCoach[]> {
  const snapshot = await getDb().collection(COACHES).get()
  const stored = new Map(snapshot.docs.map((doc) => [doc.id, doc.data() as Record<string, unknown>]))
  const ids = new Set<string>([...DEFAULT_COACHES.map((coach) => coach.id), ...stored.keys()])
  return [...ids]
    .map((id) => toCoach(id, stored.get(id) ?? {}))
    .filter((coach) => stored.get(coach.id)?.deleted !== true)
    .sort((a, b) => a.order - b.order || a.firstName.localeCompare(b.firstName))
}

export async function getCoach(coachId: string): Promise<SupportCoach> {
  const coach = (await listCoaches()).find((candidate) => candidate.id === coachId)
  if (!coach) throw new ApiError('That coach was not found.', 404, 'SUPPORT_COACH_NOT_FOUND')
  return coach
}

export interface CoachProfileUpdate {
  firstName?: string
  bio?: string
  active?: boolean
  order?: number
  coachEmail?: string | null
  avatarBackgroundHex?: string
  avatarForegroundHex?: string
}

export async function updateCoachProfile(coachId: string, update: CoachProfileUpdate): Promise<SupportCoach> {
  const changes: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() }
  for (const [name, value] of Object.entries(update)) {
    if (value !== undefined) changes[name] = name === 'coachEmail' && typeof value === 'string' ? value.toLowerCase() : value
  }
  await getDb().collection(COACHES).doc(coachId).set(changes, { merge: true })
  return getCoach(coachId)
}

export function coachIdFromName(firstName: string): string {
  const slug = firstName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!slug) throw new ApiError('Enter a name for the coach.', 400, 'SUPPORT_COACH_INVALID')
  return slug.slice(0, 40)
}

export async function saveCalendlyConnection(
  coachId: string,
  input: {
    token: string
    userUri: string
    organization: string
    accountEmail: string
    eventTypeUri: string
    eventTypeName: string
  },
): Promise<void> {
  const db = getDb()
  const batch = db.batch()
  batch.set(db.collection(COACH_SECRETS).doc(coachId), {
    calendlyToken: encryptSecret(input.token),
    updatedAt: FieldValue.serverTimestamp(),
  })
  batch.set(
    db.collection(COACHES).doc(coachId),
    {
      calendly: {
        connected: true,
        userUri: input.userUri,
        organization: input.organization,
        accountEmail: input.accountEmail,
        eventTypeUri: input.eventTypeUri,
        eventTypeName: input.eventTypeName,
        webhookRegistered: false,
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
  await batch.commit()
}

export async function markCalendlyWebhookRegistered(coachId: string): Promise<void> {
  await getDb()
    .collection(COACHES)
    .doc(coachId)
    .set({ calendly: { webhookRegistered: true }, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
}

export async function disconnectCalendly(coachId: string): Promise<void> {
  const db = getDb()
  const batch = db.batch()
  batch.delete(db.collection(COACH_SECRETS).doc(coachId))
  batch.set(
    db.collection(COACHES).doc(coachId),
    { calendly: { connected: false, webhookRegistered: false }, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  )
  await batch.commit()
}

/** The coach's decrypted Calendly token. Throws if the coach has not connected Calendly. */
export async function getCoachCalendlyToken(coachId: string): Promise<string> {
  const snapshot = await getDb().collection(COACH_SECRETS).doc(coachId).get()
  const stored = snapshot.exists ? (snapshot.data()?.calendlyToken as string | undefined) : undefined
  if (!stored) {
    throw new ApiError('This coach is not taking bookings yet.', 409, 'SUPPORT_COACH_NOT_CONNECTED')
  }
  return decryptSecret(stored)
}

export async function findCoachByEventUriOwner(userUri: string): Promise<SupportCoach | null> {
  return (await listCoaches()).find((coach) => coach.calendly.userUri === userUri) ?? null
}
