'use client'

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import { ReCaptchaV3Provider, initializeAppCheck } from 'firebase/app-check'
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'

// Public Firebase web config. Access is enforced on the server by the ops email allowlist.
const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  // App Check identifies the page by this id; without it the check is rejected.
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
}

let firebaseApp: FirebaseApp | null = null

/**
 * The Firebase project enforces App Check on sign-in, so the page proves itself with the same
 * reCAPTCHA v3 site key the Ridgits website uses. A debug token can stand in during local work.
 */
function auth() {
  if (!firebaseApp) {
    firebaseApp = getApps()[0] ?? initializeApp(firebaseConfig)
    const siteKey = process.env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY
    const debugToken = process.env.NEXT_PUBLIC_FIREBASE_APPCHECK_DEBUG_TOKEN
    if (typeof window !== 'undefined' && siteKey) {
      if (debugToken) {
        ;(self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken
      }
      initializeAppCheck(firebaseApp, { provider: new ReCaptchaV3Provider(siteKey), isTokenAutoRefreshEnabled: true })
    }
  }
  return getAuth(firebaseApp)
}

interface Coach {
  id: string
  firstName: string
  bio: string
  active: boolean
  order: number
  coachEmail: string | null
  photoUrl: string | null
  calendly: { connected: boolean; accountEmail: string | null; eventTypeName: string | null; webhookRegistered: boolean }
}

interface Booking {
  id: string
  userEmail: string
  userName: string
  coachId: string
  coachFirstName: string
  startTime: string
  startMs: number
  endMs: number
  status: string
  creditReturned: boolean
  rescheduleCount: number
  note: string | null
  callJoined: string[]
  recordingState: string | null
  transcriptState: string | null
}

interface Overview {
  viewer: string
  priceCents: number
  durationMinutes: number
  coaches: Coach[]
  bookings: Booking[]
  refunds: Array<{ transactionId: string; uid: string; atMs: number; creditRemoved: boolean }>
  documents: Array<{
    id: string
    title: string
    version: string
    requiresSignature: boolean
    publishedAtMs: number
    coaches: Array<{ coachId: string; firstName: string; signedName: string | null; signedAtMs: number | null; signatureUrl: string | null }>
  }>
  setup: {
    productId: string
    tokenEncryption: boolean
    calendlyWebhook: boolean
    calls: boolean
    recording: boolean
    transcripts: boolean
    inviteeEmailOverride: string | null
  }
}

interface EventType {
  uri: string
  name: string
  durationMinutes: number
}

const ink = '#0A0A0A'
const muted = '#666666'
const line = '#E5E5E5'

const styles: Record<string, CSSProperties> = {
  page: { fontFamily: 'system-ui, -apple-system, sans-serif', color: ink, background: '#FAFAFA', minHeight: '100vh', padding: '24px 20px 64px' },
  wrap: { maxWidth: 1080, margin: '0 auto' },
  card: { background: '#fff', border: `1px solid ${line}`, borderRadius: 8, padding: 16, marginBottom: 16 },
  h1: { fontSize: 22, fontWeight: 600, margin: 0 },
  h2: { fontSize: 16, fontWeight: 600, margin: '28px 0 12px' },
  label: { display: 'block', fontSize: 12, color: muted, marginBottom: 4 },
  input: { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: `1px solid ${line}`, borderRadius: 6, font: 'inherit', fontSize: 14 },
  button: { padding: '8px 12px', border: `1px solid ${ink}`, borderRadius: 6, background: ink, color: '#fff', font: 'inherit', fontSize: 13, cursor: 'pointer' },
  ghost: { padding: '8px 12px', border: `1px solid ${line}`, borderRadius: 6, background: '#fff', color: ink, font: 'inherit', fontSize: 13, cursor: 'pointer' },
  row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  th: { textAlign: 'left', fontSize: 12, color: muted, fontWeight: 500, padding: '8px 10px', borderBottom: `1px solid ${line}` },
  td: { fontSize: 13, padding: '10px', borderBottom: `1px solid ${line}`, verticalAlign: 'top' },
  small: { fontSize: 12, color: muted },
}

const STATUS_LABEL: Record<string, { text: string; bg: string; fg: string }> = {
  confirmed: { text: 'Booked', bg: '#D8EDDF', fg: '#1B4332' },
  needs_reschedule: { text: 'Needs new time', bg: '#FFF9E6', fg: '#7A5B00' },
  completed: { text: 'Completed', bg: '#EEEEEE', fg: '#333333' },
  no_show: { text: 'No-show', bg: '#FDE8D8', fg: '#9A3412' },
  canceled: { text: 'Canceled', bg: '#FDE2E4', fg: '#9B1C1C' },
  failed: { text: 'Not booked', bg: '#EEEEEE', fg: '#666666' },
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function Pill({ status }: { status: string }) {
  const look = STATUS_LABEL[status] ?? { text: status, bg: '#EEEEEE', fg: '#333333' }
  return <span style={{ background: look.bg, color: look.fg, borderRadius: 999, padding: '2px 8px', fontSize: 12, whiteSpace: 'nowrap' }}>{look.text}</span>
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <div style={{ fontSize: 13, display: 'flex', gap: 8, padding: '3px 0' }}>
      <span style={{ color: ok ? '#2D6A4F' : '#B45309', fontWeight: 600 }}>{ok ? 'Ready' : 'To do'}</span>
      <span>{children}</span>
    </div>
  )
}

export default function OpsDashboard() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'upcoming' | 'attention' | 'past' | 'all'>('upcoming')

  useEffect(() => onAuthStateChanged(auth(), setUser), [])

  const api = useCallback(
    async (path: string, method = 'GET', body?: unknown) => {
      const current = auth().currentUser
      if (!current) throw new Error('Sign in first.')
      const response = await fetch(path, {
        method,
        headers: { Authorization: `Bearer ${await current.getIdToken()}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const json = await response.json().catch(() => ({}))
      if (response.status === 403) setForbidden(true)
      if (!response.ok) throw new Error(json.error ?? `Request failed (${response.status})`)
      return json
    },
    [],
  )

  const reload = useCallback(async () => {
    try {
      setOverview(await api('/api/ops/support'))
      setForbidden(false)
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load')
    }
  }, [api])

  useEffect(() => {
    if (user) void reload()
    else setOverview(null)
  }, [user, reload])

  const run = useCallback(
    async (action: () => Promise<unknown>, done?: string) => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await action()
        if (done) setNotice(done)
        await reload()
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Something went wrong')
      } finally {
        setBusy(false)
      }
    },
    [reload],
  )

  const bookings = useMemo(() => {
    const all = overview?.bookings ?? []
    const now = Date.now()
    switch (filter) {
      case 'upcoming':
        return all.filter((b) => b.status === 'confirmed' && b.endMs > now).sort((a, b) => a.startMs - b.startMs)
      case 'attention':
        return all.filter((b) => b.status === 'needs_reschedule' || (b.status === 'confirmed' && b.endMs <= now))
      case 'past':
        return all.filter((b) => b.endMs <= now || ['completed', 'no_show', 'canceled'].includes(b.status))
      default:
        return all
    }
  }, [overview, filter])

  if (user === undefined) return <main style={styles.page} />

  if (!user) return <SignIn onError={setError} error={error} />

  return (
    <main style={styles.page}>
      <div style={styles.wrap}>
        <div style={{ ...styles.row, justifyContent: 'space-between', marginBottom: 20 }}>
          <h1 style={styles.h1}>Ridgits ops · Situationship Support</h1>
          <div style={styles.row}>
            <span style={styles.small}>{user.email}</span>
            <button style={styles.ghost} onClick={() => void reload()} disabled={busy}>Refresh</button>
            <button style={styles.ghost} onClick={() => void signOut(auth())}>Sign out</button>
          </div>
        </div>

        {forbidden && (
          <div style={styles.card}>
            <strong>This account does not have ops access.</strong>
            <p style={styles.small}>Sign out and sign in with an email on the ops allowlist.</p>
          </div>
        )}
        {error && !forbidden && <div style={{ ...styles.card, borderColor: '#F4212E', color: '#9B1C1C' }}>{error}</div>}
        {notice && <div style={{ ...styles.card, borderColor: '#2D6A4F', color: '#1B4332' }}>{notice}</div>}

        {overview && (
          <>
            <Stats overview={overview} />

            <h2 style={styles.h2}>Calls</h2>
            <div style={{ ...styles.row, marginBottom: 10 }}>
              {(['upcoming', 'attention', 'past', 'all'] as const).map((name) => (
                <button key={name} style={filter === name ? styles.button : styles.ghost} onClick={() => setFilter(name)}>
                  {{ upcoming: 'Upcoming', attention: 'Needs attention', past: 'Past', all: 'All' }[name]}
                </button>
              ))}
            </div>
            <div style={{ ...styles.card, padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['When', 'Coach', 'Member', 'Status', 'Actions'].map((heading) => (
                      <th key={heading} style={styles.th}>{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bookings.length === 0 && (
                    <tr><td style={{ ...styles.td, color: muted }} colSpan={5}>No calls here.</td></tr>
                  )}
                  {bookings.map((booking) => (
                    <BookingRow key={booking.id} booking={booking} api={api} run={run} busy={busy} />
                  ))}
                </tbody>
              </table>
            </div>

            <h2 style={styles.h2}>Coaches</h2>
            {overview.coaches.map((coach) => (
              <CoachCard key={coach.id} coach={coach} api={api} run={run} busy={busy} expectedMinutes={overview.durationMinutes} />
            ))}
            <AddCoach api={api} run={run} busy={busy} />

            <h2 style={styles.h2}>Consultant documents</h2>
            <Documents documents={overview.documents} api={api} run={run} busy={busy} />

            <h2 style={styles.h2}>Give a free call</h2>
            <GrantCredit api={api} run={run} busy={busy} />

            {overview.refunds.length > 0 && (
              <>
                <h2 style={styles.h2}>Apple refunds</h2>
                <div style={styles.card}>
                  {overview.refunds.map((refund) => (
                    <div key={refund.transactionId} style={{ fontSize: 13, padding: '4px 0' }}>
                      {when(refund.atMs)} · member {refund.uid} ·{' '}
                      {refund.creditRemoved ? 'unused credit removed' : 'credit was already spent on a call — review'}
                    </div>
                  ))}
                </div>
              </>
            )}

            <h2 style={styles.h2}>Setup</h2>
            <div style={styles.card}>
              <Check ok={overview.setup.tokenEncryption}>Calendly token encryption key (SUPPORT_SECRETS_KEY)</Check>
              <Check ok={overview.setup.calendlyWebhook}>Calendly cancellation notices (CALENDLY_WEBHOOK_SIGNING_KEY)</Check>
              <Check ok={overview.coaches.some((coach) => coach.active && coach.calendly.connected)}>At least one active coach connected to Calendly</Check>
              <Check ok={overview.setup.calls}>Live calls (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)</Check>
              <Check ok={overview.setup.recording}>Call recording (SUPPORT_RECORDINGS_BUCKET)</Check>
              <Check ok={overview.setup.transcripts}>Transcripts (DEEPGRAM_API_KEY)</Check>
              <p style={styles.small}>
                App Store product: <code>{overview.setup.productId}</code> (consumable, ${(overview.priceCents / 100).toFixed(2)}).{' '}
                {overview.setup.inviteeEmailOverride
                  ? `Calendly invitations go to ${overview.setup.inviteeEmailOverride}.`
                  : 'Calendly invitations go to the member’s own email.'}
              </p>
            </div>
          </>
        )}
      </div>
    </main>
  )
}

type Api = (path: string, method?: string, body?: unknown) => Promise<Record<string, unknown>>
type Run = (action: () => Promise<unknown>, done?: string) => Promise<void>

function SignIn({ onError, error }: { onError: (message: string | null) => void; error: string | null }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const attempt = async (action: () => Promise<unknown>) => {
    onError(null)
    try {
      await action()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : 'Sign-in failed')
    }
  }
  return (
    <main style={styles.page}>
      <div style={{ ...styles.card, maxWidth: 360, margin: '80px auto' }}>
        <h1 style={{ ...styles.h1, marginBottom: 16 }}>Ridgits ops</h1>
        <button style={{ ...styles.button, width: '100%' }} onClick={() => void attempt(() => signInWithPopup(auth(), new GoogleAuthProvider()))}>
          Continue with Google
        </button>
        <p style={{ ...styles.small, textAlign: 'center', margin: '14px 0' }}>or</p>
        <label style={styles.label}>Email</label>
        <input style={styles.input} type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <label style={{ ...styles.label, marginTop: 10 }}>Password</label>
        <input style={styles.input} type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <button style={{ ...styles.ghost, width: '100%', marginTop: 12 }} onClick={() => void attempt(() => signInWithEmailAndPassword(auth(), email, password))}>
          Sign in
        </button>
        {error && <p style={{ color: '#9B1C1C', fontSize: 13 }}>{error}</p>}
      </div>
    </main>
  )
}

function Stats({ overview }: { overview: Overview }) {
  const now = Date.now()
  const sold = overview.bookings.filter((b) => b.status !== 'failed' && !b.creditReturned)
  const items = [
    ['Upcoming calls', overview.bookings.filter((b) => b.status === 'confirmed' && b.endMs > now).length],
    ['Need a new time', overview.bookings.filter((b) => b.status === 'needs_reschedule').length],
    ['Completed', overview.bookings.filter((b) => b.status === 'completed').length],
    ['Calls sold', `${sold.length} · $${((sold.length * overview.priceCents) / 100).toLocaleString()}`],
  ] as const
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ ...styles.card, marginBottom: 0 }}>
          <div style={styles.small}>{label}</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{value}</div>
        </div>
      ))}
    </div>
  )
}

function BookingRow({ booking, api, run, busy }: { booking: Booking; api: Api; run: Run; busy: boolean }) {
  const [slots, setSlots] = useState<string[] | null>(null)
  const [choice, setChoice] = useState('')
  const [transcript, setTranscript] = useState<{ text: string; utterances: Array<{ speaker: number; text: string }> } | null | undefined>(undefined)
  const act = (body: Record<string, unknown>, done: string) => run(() => api(`/api/ops/support/bookings/${booking.id}`, 'POST', body), done)
  const live = booking.status === 'confirmed' || booking.status === 'needs_reschedule'
  const hasOutcome = ['confirmed', 'completed', 'no_show'].includes(booking.status)

  return (
    <tr>
      <td style={styles.td}>
        {when(booking.startMs)}
        {booking.rescheduleCount > 0 && <div style={styles.small}>moved {booking.rescheduleCount}×</div>}
      </td>
      <td style={styles.td}>{booking.coachFirstName}</td>
      <td style={styles.td}>
        {booking.userName}
        <div style={styles.small}>{booking.userEmail}</div>
      </td>
      <td style={styles.td}>
        <Pill status={booking.status} />
        {booking.creditReturned && <div style={styles.small}>credit returned</div>}
        {booking.note && <div style={styles.small}>{booking.note}</div>}
        {booking.callJoined.length > 0 && <div style={styles.small}>joined: {booking.callJoined.join(' + ')}</div>}
        {booking.transcriptState && <div style={styles.small}>transcript: {booking.transcriptState.replace('_', ' ')}</div>}
      </td>
      <td style={styles.td}>
        <div style={styles.row}>
          {live && slots === null && (
            <button
              style={styles.ghost}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await api(`/api/ops/support/coaches/${booking.coachId}/availability`)
                  setSlots((result.slots as string[]) ?? [])
                })
              }
            >
              Move
            </button>
          )}
          {live && slots !== null && (
            <>
              <select style={{ ...styles.input, width: 210 }} value={choice} onChange={(event) => setChoice(event.target.value)}>
                <option value="">{slots.length ? 'Pick a new time' : 'No open times'}</option>
                {slots.map((slot) => (
                  <option key={slot} value={slot}>{when(Date.parse(slot))}</option>
                ))}
              </select>
              <button style={styles.button} disabled={busy || !choice} onClick={() => void act({ action: 'reschedule', startTime: choice }, 'Call moved.').then(() => setSlots(null))}>
                Save
              </button>
            </>
          )}
          {hasOutcome && booking.status !== 'completed' && (
            <button style={styles.ghost} disabled={busy} onClick={() => void act({ action: 'mark', outcome: 'completed' }, 'Marked completed.')}>Completed</button>
          )}
          {hasOutcome && booking.status !== 'no_show' && (
            <button style={styles.ghost} disabled={busy} onClick={() => void act({ action: 'mark', outcome: 'no_show' }, 'Marked as a no-show.')}>No-show</button>
          )}
          {hasOutcome && !booking.creditReturned && (
            <button
              style={styles.ghost}
              disabled={busy}
              onClick={() => {
                if (window.confirm('Take this call off the calendar and let the member pick a new time for free?')) {
                  void act({ action: 'allow_reschedule' }, 'Reopened. The member can pick a new time.')
                }
              }}
            >
              Reopen
            </button>
          )}
          {booking.transcriptState && (
            <button
              style={styles.ghost}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const path = `/api/ops/support/bookings/${booking.id}/transcript`
                  const result = await api(path, booking.transcriptState === 'failed' ? 'POST' : 'GET')
                  setTranscript((result.transcript as typeof transcript) ?? null)
                })
              }
            >
              {booking.transcriptState === 'failed' ? 'Retry transcript' : 'Transcript'}
            </button>
          )}
          {live && (
            <button
              style={{ ...styles.ghost, color: '#9B1C1C' }}
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Cancel this call? It is removed from the coach’s calendar.')) return
                const returnCredit = window.confirm('Give the member their call credit back so they can book again?\n\nOK = return the credit. Cancel = keep it (no credit, no refund).')
                void act({ action: 'cancel', returnCredit }, returnCredit ? 'Canceled and credit returned.' : 'Canceled.')
              }}
            >
              Cancel
            </button>
          )}
        </div>
        {transcript !== undefined && (
          <div style={{ marginTop: 10, padding: 10, background: '#F7F7F7', borderRadius: 6, maxHeight: 320, overflowY: 'auto', fontSize: 13, lineHeight: 1.5 }}>
            {transcript === null && 'No transcript is saved for this call.'}
            {transcript && transcript.utterances.length === 0 && (transcript.text || 'The transcript is empty.')}
            {transcript?.utterances.map((line, index) => (
              <div key={index}>
                <strong>Speaker {line.speaker + 1}:</strong> {line.text}
              </div>
            ))}
            <div style={{ marginTop: 8 }}>
              <button style={styles.ghost} onClick={() => setTranscript(undefined)}>Hide</button>
            </div>
          </div>
        )}
      </td>
    </tr>
  )
}

function CoachCard({ coach, api, run, busy, expectedMinutes }: { coach: Coach; api: Api; run: Run; busy: boolean; expectedMinutes: number }) {
  const [firstName, setFirstName] = useState(coach.firstName)
  const [bio, setBio] = useState(coach.bio)
  const [coachEmail, setCoachEmail] = useState(coach.coachEmail ?? '')
  const [connecting, setConnecting] = useState(false)
  const [token, setToken] = useState('')
  const [eventTypes, setEventTypes] = useState<EventType[] | null>(null)
  const [eventTypeUri, setEventTypeUri] = useState('')
  const [slots, setSlots] = useState<string[] | null>(null)
  const base = `/api/ops/support/coaches/${coach.id}`

  return (
    <div style={styles.card}>
      <div style={{ ...styles.row, justifyContent: 'space-between' }}>
        <div style={styles.row}>
          {coach.photoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coach.photoUrl} alt="" width={36} height={36} style={{ borderRadius: 18, objectFit: 'cover' }} />
          )}
          <strong style={{ fontSize: 16 }}>{coach.firstName}</strong>
          {!coach.photoUrl && <span style={styles.small}>no photo yet (the coach adds it in the app)</span>}
        </div>
        <label style={{ ...styles.row, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={coach.active}
            disabled={busy}
            onChange={(event) => void run(() => api(base, 'PATCH', { active: event.target.checked }), event.target.checked ? 'Coach is now shown in the app.' : 'Coach is now hidden in the app.')}
          />
          Shown in the app
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 12 }}>
        <div>
          <label style={styles.label}>First name</label>
          <input style={styles.input} value={firstName} onChange={(event) => setFirstName(event.target.value)} />
        </div>
        <div>
          <label style={styles.label}>Coach’s own Ridgits sign-in email (to take calls in the app)</label>
          <input style={styles.input} type="email" value={coachEmail} onChange={(event) => setCoachEmail(event.target.value)} />
        </div>
      </div>
      <label style={{ ...styles.label, marginTop: 12 }}>Bio shown on the card</label>
      <textarea style={{ ...styles.input, minHeight: 84 }} value={bio} onChange={(event) => setBio(event.target.value)} />
      <div style={{ ...styles.row, marginTop: 10 }}>
        <button style={styles.button} disabled={busy} onClick={() => void run(() => api(base, 'PATCH', { firstName, bio, coachEmail }), 'Coach saved.')}>Save</button>
      </div>

      <div style={{ borderTop: `1px solid ${line}`, marginTop: 14, paddingTop: 12 }}>
        <div style={{ ...styles.row, justifyContent: 'space-between' }}>
          <div style={{ fontSize: 13 }}>
            <strong>Calendly:</strong>{' '}
            {coach.calendly.connected
              ? `connected as ${coach.calendly.accountEmail ?? 'unknown'} · “${coach.calendly.eventTypeName ?? ''}”${coach.calendly.webhookRegistered ? '' : ' · cancellation notices not set up'}`
              : 'not connected'}
          </div>
          <div style={styles.row}>
            {coach.calendly.connected && (
              <button style={styles.ghost} disabled={busy} onClick={() => void run(async () => setSlots(((await api(`${base}/availability`)).slots as string[]) ?? []))}>
                Show open times
              </button>
            )}
            <button style={styles.ghost} onClick={() => setConnecting(!connecting)}>{coach.calendly.connected ? 'Reconnect' : 'Connect'}</button>
            {coach.calendly.connected && (
              <button
                style={{ ...styles.ghost, color: '#9B1C1C' }}
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Disconnect ${coach.firstName}'s Calendly? The app stops showing their times.`)) {
                    void run(() => api(`${base}/calendly`, 'DELETE'), 'Calendly disconnected.')
                  }
                }}
              >
                Disconnect
              </button>
            )}
          </div>
        </div>

        {slots && (
          <p style={styles.small}>
            {slots.length} open times in the next two weeks{slots.length ? `: ${slots.slice(0, 6).map((slot) => when(Date.parse(slot))).join(' · ')}${slots.length > 6 ? ' …' : ''}` : '.'}
          </p>
        )}

        {connecting && (
          <div style={{ marginTop: 10 }}>
            <label style={styles.label}>
              {coach.firstName}’s Calendly personal access token (Calendly → Integrations → API and webhooks)
            </label>
            <div style={styles.row}>
              <input style={{ ...styles.input, flex: 1, minWidth: 240 }} type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" />
              <button
                style={styles.ghost}
                disabled={busy || token.length < 20}
                onClick={() => void run(async () => setEventTypes(((await api(`${base}/calendly`, 'POST', { token })).eventTypes as EventType[]) ?? []))}
              >
                Find event types
              </button>
            </div>
            {eventTypes && (
              <div style={{ ...styles.row, marginTop: 10 }}>
                <select style={{ ...styles.input, flex: 1, minWidth: 240 }} value={eventTypeUri} onChange={(event) => setEventTypeUri(event.target.value)}>
                  <option value="">{eventTypes.length ? `Pick the ${expectedMinutes}-minute event type` : 'No active event types found'}</option>
                  {eventTypes.map((eventType) => (
                    <option key={eventType.uri} value={eventType.uri}>
                      {eventType.name} · {eventType.durationMinutes} min{eventType.durationMinutes === expectedMinutes ? '' : ' (wrong length)'}
                    </option>
                  ))}
                </select>
                <button
                  style={styles.button}
                  disabled={busy || !eventTypeUri}
                  onClick={() =>
                    void run(async () => {
                      await api(`${base}/calendly`, 'POST', { token, eventTypeUri })
                      setToken('')
                      setEventTypes(null)
                      setConnecting(false)
                    }, 'Calendly connected.')
                  }
                >
                  Save connection
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function AddCoach({ api, run, busy }: { api: Api; run: Run; busy: boolean }) {
  const [firstName, setFirstName] = useState('')
  return (
    <div style={{ ...styles.card, ...styles.row }}>
      <input style={{ ...styles.input, width: 220 }} placeholder="New coach’s first name" value={firstName} onChange={(event) => setFirstName(event.target.value)} />
      <button style={styles.ghost} disabled={busy || !firstName.trim()} onClick={() => void run(() => api('/api/ops/support/coaches', 'POST', { firstName }), 'Coach added. They stay hidden until you switch them on.').then(() => setFirstName(''))}>
        Add coach
      </button>
    </div>
  )
}

function Documents({ documents, api, run, busy }: { documents: Overview['documents']; api: Api; run: Run; busy: boolean }) {
  const [title, setTitle] = useState('')
  const [version, setVersion] = useState('1.0')
  const [requiresSignature, setRequiresSignature] = useState(true)
  const [acknowledgement, setAcknowledgement] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const upload = () =>
    run(async () => {
      if (!file) throw new Error('Choose a PDF.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
      }
      await api('/api/ops/support/documents', 'POST', { title, version, requiresSignature, acknowledgement, pdfBase64: btoa(binary) })
      setTitle('')
      setAcknowledgement('')
      setFile(null)
    }, 'Document added to every consultant’s inbox.')

  return (
    <>
      {documents.length === 0 && <div style={{ ...styles.card, color: muted, fontSize: 13 }}>No documents yet.</div>}
      {documents.map((document) => (
        <div key={document.id} style={styles.card}>
          <div style={{ ...styles.row, justifyContent: 'space-between' }}>
            <div>
              <strong>{document.title}</strong> <span style={styles.small}>v{document.version} · added {when(document.publishedAtMs)}</span>
            </div>
            <button
              style={{ ...styles.ghost, color: '#9B1C1C' }}
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Remove “${document.title}” from consultants’ inboxes? Signatures already given are kept.`)) {
                  void run(() => api(`/api/ops/support/documents/${document.id}`, 'DELETE'), 'Document removed.')
                }
              }}
            >
              Remove
            </button>
          </div>
          {document.requiresSignature ? (
            document.coaches.map((coach) => (
              <div key={coach.coachId} style={{ fontSize: 13, padding: '3px 0' }}>
                <span style={{ color: coach.signedAtMs ? '#2D6A4F' : '#B45309', fontWeight: 600 }}>{coach.signedAtMs ? 'Signed' : 'Not signed'}</span>{' '}
                {coach.firstName}
                {coach.signedAtMs ? ` · signed as “${coach.signedName}” on ${when(coach.signedAtMs)}` : ' · cannot take calls until signed'}
                {coach.signatureUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={coach.signatureUrl} alt={`Signature of ${coach.signedName}`} height={36} style={{ display: 'block', marginTop: 4, border: `1px solid ${line}`, borderRadius: 4, background: '#fff' }} />
                )}
              </div>
            ))
          ) : (
            <div style={styles.small}>For reading only; no signature needed.</div>
          )}
        </div>
      ))}
      <div style={styles.card}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <div>
            <label style={styles.label}>Title</label>
            <input style={styles.input} value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div>
            <label style={styles.label}>Version</label>
            <input style={styles.input} value={version} onChange={(event) => setVersion(event.target.value)} />
          </div>
          <div>
            <label style={styles.label}>PDF (up to 3 MB)</label>
            <input type="file" accept="application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </div>
        </div>
        <label style={{ ...styles.row, fontSize: 13, marginTop: 12 }}>
          <input type="checkbox" checked={requiresSignature} onChange={(event) => setRequiresSignature(event.target.checked)} />
          Consultants must read and sign this before taking calls
        </label>
        {requiresSignature && (
          <>
            <label style={{ ...styles.label, marginTop: 10 }}>Statement they agree to when signing (written as “I …”)</label>
            <textarea style={{ ...styles.input, minHeight: 70 }} value={acknowledgement} onChange={(event) => setAcknowledgement(event.target.value)} />
          </>
        )}
        <div style={{ marginTop: 10 }}>
          <button style={styles.button} disabled={busy || !title.trim() || !file || (requiresSignature && !acknowledgement.trim())} onClick={() => void upload()}>
            Add document
          </button>
        </div>
      </div>
    </>
  )
}

function GrantCredit({ api, run, busy }: { api: Api; run: Run; busy: boolean }) {
  const [email, setEmail] = useState('')
  return (
    <div style={{ ...styles.card, ...styles.row }}>
      <input style={{ ...styles.input, width: 280 }} type="email" placeholder="Member’s email" value={email} onChange={(event) => setEmail(event.target.value)} />
      <button
        style={styles.ghost}
        disabled={busy || !email.includes('@')}
        onClick={() => {
          if (window.confirm(`Give ${email} one free call credit?`)) {
            void run(() => api('/api/ops/support/credits', 'POST', { email, amount: 1 }), `One call credit given to ${email}.`).then(() => setEmail(''))
          }
        }}
      >
        Give one call credit
      </button>
    </div>
  )
}
