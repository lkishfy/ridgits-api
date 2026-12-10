import { FieldValue } from 'firebase-admin/firestore'
import {
  AccessToken,
  EgressClient,
  EgressStatus,
  EncodedFileOutput,
  EncodedFileType,
  GCPUpload,
  WebhookReceiver,
  type WebhookEvent,
} from 'livekit-server-sdk'
import { ApiError } from '@/lib/api-errors'
import { getDb, getStorageInstance, normalizeFirebasePrivateKey } from '@/lib/firebase-admin'
import { getBooking, type SupportBooking } from '@/lib/support/bookings'
import { getCoach } from '@/lib/support/coaches'
import { unsignedRequiredDocuments } from '@/lib/support/documents'
import { notifyOtherSideOfJoin } from '@/lib/support/notifications'

/**
 * Calls are live audio between two people: the member and their coach, each in the Ridgits app.
 * LiveKit carries the audio. The call is recorded as one audio file, and Deepgram turns that
 * file into a transcript afterwards. No AI takes part in the call.
 */

const BOOKINGS = 'supportBookings'
const TRANSCRIPTS = 'supportTranscripts'
const JOIN_EARLY_MS = 10 * 60 * 1000
const JOIN_LATE_MS = 15 * 60 * 1000
const ROOM_PREFIX = 'support-'

export type CallRole = 'member' | 'coach'

interface LiveKitConfig {
  url: string
  apiKey: string
  apiSecret: string
}

function liveKitConfig(): LiveKitConfig {
  const url = process.env.LIVEKIT_URL?.trim()
  const apiKey = process.env.LIVEKIT_API_KEY?.trim()
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim()
  if (!url || !apiKey || !apiSecret) {
    throw new ApiError('Calls are not available yet. Please try again later.', 503, 'SUPPORT_CALLS_UNAVAILABLE')
  }
  return { url, apiKey, apiSecret }
}

export function isLiveKitConfigured(): boolean {
  return Boolean(process.env.LIVEKIT_URL?.trim() && process.env.LIVEKIT_API_KEY?.trim() && process.env.LIVEKIT_API_SECRET?.trim())
}

export function isDeepgramConfigured(): boolean {
  return Boolean(process.env.DEEPGRAM_API_KEY?.trim())
}

function recordingsBucket(): string | null {
  return process.env.SUPPORT_RECORDINGS_BUCKET?.trim() || null
}

export function isRecordingConfigured(): boolean {
  return Boolean(recordingsBucket())
}

export function roomNameFor(bookingId: string): string {
  return `${ROOM_PREFIX}${bookingId}`
}

export function bookingIdFromRoom(roomName: string | undefined): string | null {
  return roomName?.startsWith(ROOM_PREFIX) ? roomName.slice(ROOM_PREFIX.length) : null
}

/** Whether a call that runs from `startMs` to `endMs` can be joined at `nowMs`. */
export function joinWindow(startMs: number, endMs: number, nowMs: number): 'early' | 'open' | 'over' {
  if (nowMs < startMs - JOIN_EARLY_MS) return 'early'
  if (nowMs > endMs + JOIN_LATE_MS) return 'over'
  return 'open'
}

/**
 * Works out whether the signed-in person belongs on this call: the member who booked it, or
 * the coach whose sign-in email is set on the coach record. Anyone else is told it does not exist.
 */
export async function callRoleFor(
  booking: SupportBooking,
  user: { uid: string; email: string | null; emailVerified: boolean },
): Promise<CallRole> {
  if (booking.uid === user.uid) return 'member'
  if (user.emailVerified && user.email) {
    const coach = await getCoach(booking.coachId)
    if (coach.coachEmail && coach.coachEmail === user.email.toLowerCase()) return 'coach'
  }
  throw new ApiError('That call was not found.', 404, 'SUPPORT_BOOKING_NOT_FOUND')
}

export async function joinCall(
  bookingId: string,
  user: { uid: string; email: string | null; emailVerified: boolean },
) {
  const booking = await getBooking(bookingId)
  const role = await callRoleFor(booking, user)
  if (booking.status !== 'confirmed') {
    throw new ApiError('This call is not scheduled right now.', 409, 'SUPPORT_CALL_NOT_SCHEDULED')
  }
  if (role === 'coach' && (await unsignedRequiredDocuments(booking.coachId)).length > 0) {
    throw new ApiError('Read and sign the consultant guidelines in your documents before taking calls.', 403, 'SUPPORT_DOCUMENTS_UNSIGNED')
  }
  const window = joinWindow(booking.startMs, booking.endMs, Date.now())
  if (window === 'early') {
    throw new ApiError('You can join 10 minutes before your call starts.', 409, 'SUPPORT_CALL_TOO_EARLY')
  }
  if (window === 'over') {
    throw new ApiError('This call has ended.', 409, 'SUPPORT_CALL_OVER')
  }

  const config = liveKitConfig()
  const room = roomNameFor(booking.id)
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    // Identity carries the role, never a name or email.
    identity: `${role}-${user.uid}`,
    name: role === 'coach' ? booking.coachFirstName : booking.userName,
    ttl: '50m',
  })
  token.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false })

  return {
    url: config.url,
    token: await token.toJwt(),
    role,
    otherName: role === 'coach' ? booking.userName : booking.coachFirstName,
    startTime: booking.startTime,
    endTime: booking.endTime,
    recorded: isRecordingConfigured(),
  }
}

// MARK: Recording

function gcpCredentialsJson(): string {
  const explicit = process.env.SUPPORT_RECORDINGS_GCP_CREDENTIALS?.trim()
  if (explicit) return explicit
  return JSON.stringify({
    type: 'service_account',
    project_id: process.env.FIREBASE_PROJECT_ID?.trim(),
    client_email: process.env.FIREBASE_CLIENT_EMAIL?.trim(),
    private_key: normalizeFirebasePrivateKey(process.env.FIREBASE_PRIVATE_KEY ?? ''),
    token_uri: 'https://oauth2.googleapis.com/token',
  })
}

function recordingPath(bookingId: string): string {
  return `support-calls/${bookingId}.ogg`
}

/** Starts one audio-only recording once both people are in the room. Runs at most once per booking. */
async function startRecordingIfReady(bookingId: string): Promise<void> {
  const bucket = recordingsBucket()
  if (!bucket) return
  const db = getDb()
  const ref = db.collection(BOOKINGS).doc(bookingId)
  const claimed = await db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data()
    const joined = new Set<string>((data?.callJoined as string[] | undefined) ?? [])
    if (!data || !joined.has('member') || !joined.has('coach') || data.recordingState) return false
    tx.update(ref, { recordingState: 'starting' })
    return true
  })
  if (!claimed) return

  try {
    const config = liveKitConfig()
    const egress = new EgressClient(config.url.replace(/^ws/, 'http'), config.apiKey, config.apiSecret)
    const info = await egress.startRoomCompositeEgress(
      roomNameFor(bookingId),
      new EncodedFileOutput({
        fileType: EncodedFileType.OGG,
        filepath: recordingPath(bookingId),
        output: { case: 'gcp', value: new GCPUpload({ credentials: gcpCredentialsJson(), bucket }) },
      }),
      { audioOnly: true },
    )
    await ref.update({ recordingState: 'recording', recordingEgressId: info.egressId })
  } catch (error) {
    console.error('[support/calls] recording did not start', bookingId, error)
    await ref.update({ recordingState: 'failed' })
  }
}

// MARK: Transcript

export interface SupportTranscript {
  bookingId: string
  text: string
  utterances: Array<{ speaker: number; start: number; end: number; text: string }>
  durationSeconds: number
  createdAtMs: number
}

/** Shapes Deepgram's pre-recorded response into what we store. */
export function transcriptFromDeepgram(bookingId: string, json: Record<string, unknown>, nowMs: number): SupportTranscript {
  const results = (json.results ?? {}) as Record<string, unknown>
  const channels = (results.channels as Array<{ alternatives?: Array<{ transcript?: string }> }> | undefined) ?? []
  const utterances = (results.utterances as Array<Record<string, unknown>> | undefined) ?? []
  const metadata = (json.metadata ?? {}) as Record<string, unknown>
  return {
    bookingId,
    text: channels[0]?.alternatives?.[0]?.transcript ?? '',
    utterances: utterances.map((item) => ({
      speaker: typeof item.speaker === 'number' ? item.speaker : 0,
      start: Number(item.start ?? 0),
      end: Number(item.end ?? 0),
      text: String(item.transcript ?? ''),
    })),
    durationSeconds: Number(metadata.duration ?? 0),
    createdAtMs: nowMs,
  }
}

async function transcribeRecording(bookingId: string): Promise<void> {
  const ref = getDb().collection(BOOKINGS).doc(bookingId)
  const apiKey = process.env.DEEPGRAM_API_KEY?.trim()
  const bucket = recordingsBucket()
  if (!apiKey || !bucket) {
    await ref.update({ transcriptState: 'not_configured' })
    return
  }
  try {
    await ref.update({ transcriptState: 'transcribing' })
    const [audioUrl] = await getStorageInstance()
      .bucket(bucket)
      .file(recordingPath(bookingId))
      .getSignedUrl({ action: 'read', expires: Date.now() + 60 * 60 * 1000 })
    const response = await fetch(
      'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&utterances=true&diarize_model=latest',
      {
        method: 'POST',
        headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: audioUrl }),
      },
    )
    if (!response.ok) throw new Error(`Deepgram responded ${response.status}`)
    const transcript = transcriptFromDeepgram(bookingId, (await response.json()) as Record<string, unknown>, Date.now())
    await getDb().collection(TRANSCRIPTS).doc(bookingId).set(transcript)
    await ref.update({ transcriptState: 'ready' })
  } catch (error) {
    console.error('[support/calls] transcript failed', bookingId, error)
    await ref.update({ transcriptState: 'failed' })
  }
}

export async function getTranscript(bookingId: string): Promise<SupportTranscript | null> {
  const snapshot = await getDb().collection(TRANSCRIPTS).doc(bookingId).get()
  return snapshot.exists ? (snapshot.data() as SupportTranscript) : null
}

/** Ops can re-run the transcript if it failed (the recording file must still exist). */
export async function retryTranscript(bookingId: string): Promise<void> {
  await getBooking(bookingId)
  await transcribeRecording(bookingId)
}

// MARK: LiveKit webhook

export async function parseLiveKitWebhook(rawBody: string, authHeader: string | null): Promise<WebhookEvent> {
  const config = liveKitConfig()
  return new WebhookReceiver(config.apiKey, config.apiSecret).receive(rawBody, authHeader ?? undefined)
}

function roleFromIdentity(identity: string | undefined): CallRole | null {
  if (identity?.startsWith('member-')) return 'member'
  if (identity?.startsWith('coach-')) return 'coach'
  return null
}

export async function handleLiveKitEvent(event: WebhookEvent): Promise<string> {
  const bookingId = bookingIdFromRoom(event.room?.name ?? event.egressInfo?.roomName)
  if (!bookingId) return 'ignored: not a support call'
  const ref = getDb().collection(BOOKINGS).doc(bookingId)
  if (!(await ref.get()).exists) return 'ignored: unknown booking'

  switch (event.event) {
    case 'participant_joined': {
      const role = roleFromIdentity(event.participant?.identity)
      if (!role) return 'ignored: unknown participant'
      await ref.update({ callJoined: FieldValue.arrayUnion(role), [`callJoinedAtMs.${role}`]: Date.now() })
      await notifyOtherSideOfJoin(bookingId, role)
      await startRecordingIfReady(bookingId)
      return `joined: ${role}`
    }
    case 'room_finished': {
      const data = (await ref.get()).data()
      const joined = new Set<string>((data?.callJoined as string[] | undefined) ?? [])
      // Both people were on the call, so it happened. A one-sided room is left for ops to judge.
      if (data?.status === 'confirmed' && joined.has('member') && joined.has('coach')) {
        await ref.update({
          status: 'completed',
          updatedAtMs: Date.now(),
          history: FieldValue.arrayUnion({ atMs: Date.now(), actor: 'system', action: 'completed', from: data.startTime }),
        })
        return 'completed'
      }
      return 'room finished'
    }
    case 'egress_ended': {
      if (event.egressInfo?.status !== EgressStatus.EGRESS_COMPLETE) {
        await ref.update({ recordingState: 'failed' })
        return 'recording failed'
      }
      await ref.update({ recordingState: 'saved' })
      await transcribeRecording(bookingId)
      return 'recording saved'
    }
    default:
      return 'ignored'
  }
}
