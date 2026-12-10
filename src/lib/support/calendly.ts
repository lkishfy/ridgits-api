import { createHmac, timingSafeEqual } from 'crypto'

const CALENDLY_API = 'https://api.calendly.com'

export class CalendlyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly title?: string,
    /** Permissions Calendly says the token is missing, when it refuses for that reason. */
    readonly requiredScopes: string[] = [],
  ) {
    super(message)
    this.name = 'CalendlyError'
  }
}

async function calendlyRequest<T>(
  token: string,
  method: 'GET' | 'POST',
  path: string,
  options: { query?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const url = new URL(path.startsWith('http') ? path : `${CALENDLY_API}${path}`)
  for (const [name, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(name, value)
  }
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store',
  })
  const text = await response.text()
  let json: Record<string, unknown> = {}
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    json = {}
  }
  if (!response.ok) {
    const message = typeof json.message === 'string' ? json.message : `Calendly request failed (${response.status})`
    throw new CalendlyError(
      message,
      response.status,
      typeof json.title === 'string' ? json.title : undefined,
      requiredScopesFrom(json),
    )
  }
  return json as T
}

/** Calendly lists missing permissions as `required_scopes`, at the top level or inside `details`. */
export function requiredScopesFrom(json: Record<string, unknown>): string[] {
  const candidates = [json.required_scopes, (json.details as Record<string, unknown> | undefined)?.required_scopes]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter((scope): scope is string => typeof scope === 'string')
  }
  if (Array.isArray(json.details)) {
    for (const detail of json.details as Array<Record<string, unknown>>) {
      if (Array.isArray(detail?.required_scopes)) {
        return (detail.required_scopes as unknown[]).filter((scope): scope is string => typeof scope === 'string')
      }
    }
  }
  return []
}

export interface CalendlyUser {
  uri: string
  name: string
  email: string
  timezone: string
  schedulingUrl: string
  organization: string
}

export async function getCalendlyUser(token: string): Promise<CalendlyUser> {
  const { resource } = await calendlyRequest<{ resource: Record<string, string> }>(token, 'GET', '/users/me')
  return {
    uri: resource.uri,
    name: resource.name,
    email: resource.email,
    timezone: resource.timezone,
    schedulingUrl: resource.scheduling_url,
    organization: resource.current_organization,
  }
}

export interface CalendlyEventType {
  uri: string
  name: string
  durationMinutes: number
  active: boolean
  schedulingUrl: string
}

export async function listCalendlyEventTypes(token: string, userUri: string): Promise<CalendlyEventType[]> {
  const { collection } = await calendlyRequest<{ collection: Array<Record<string, unknown>> }>(
    token,
    'GET',
    '/event_types',
    { query: { user: userUri, active: 'true', count: '100' } },
  )
  return collection.map((item) => ({
    uri: String(item.uri),
    name: String(item.name),
    durationMinutes: Number(item.duration),
    active: item.active === true,
    schedulingUrl: String(item.scheduling_url ?? ''),
  }))
}

/** Open start times (ISO, UTC) for an event type. The range may span at most 31 days. */
export async function listCalendlyAvailableTimes(
  token: string,
  eventTypeUri: string,
  start: Date,
  end: Date,
): Promise<string[]> {
  const { collection } = await calendlyRequest<{ collection: Array<{ status: string; start_time: string }> }>(
    token,
    'GET',
    '/event_type_available_times',
    { query: { event_type: eventTypeUri, start_time: start.toISOString(), end_time: end.toISOString() } },
  )
  return collection.filter((item) => item.status === 'available').map((item) => item.start_time)
}

export interface CalendlyBooking {
  inviteeUri: string
  eventUri: string
  cancelUrl: string | null
  rescheduleUrl: string | null
}

export async function createCalendlyInvitee(
  token: string,
  input: { eventTypeUri: string; startTime: string; name: string; email: string; timezone: string },
): Promise<CalendlyBooking> {
  const { resource } = await calendlyRequest<{ resource: Record<string, string | null> }>(token, 'POST', '/invitees', {
    body: {
      event_type: input.eventTypeUri,
      start_time: input.startTime,
      invitee: { name: input.name, email: input.email, timezone: input.timezone },
    },
  })
  return {
    inviteeUri: String(resource.uri),
    eventUri: String(resource.event),
    cancelUrl: resource.cancel_url ?? null,
    rescheduleUrl: resource.reschedule_url ?? null,
  }
}

function lastPathSegment(uri: string): string {
  return uri.replace(/\/+$/, '').split('/').pop() ?? ''
}

export async function cancelCalendlyEvent(token: string, eventUri: string, reason: string): Promise<void> {
  const uuid = lastPathSegment(eventUri)
  await calendlyRequest(token, 'POST', `/scheduled_events/${encodeURIComponent(uuid)}/cancellation`, {
    body: { reason },
  })
}

export async function getCalendlyEventStart(token: string, eventUri: string): Promise<string> {
  const { resource } = await calendlyRequest<{ resource: { start_time: string } }>(token, 'GET', eventUri)
  return resource.start_time
}

export async function getCalendlyInviteeEvent(token: string, inviteeUri: string): Promise<string> {
  const { resource } = await calendlyRequest<{ resource: { event: string } }>(token, 'GET', inviteeUri)
  return resource.event
}

export async function createCalendlyWebhook(
  token: string,
  input: { url: string; organization: string; user: string; signingKey: string },
): Promise<{ uri: string; alreadyExisted: boolean }> {
  try {
    const { resource } = await calendlyRequest<{ resource: { uri: string } }>(token, 'POST', '/webhook_subscriptions', {
      body: {
        url: input.url,
        events: ['invitee.canceled'],
        organization: input.organization,
        user: input.user,
        scope: 'user',
        signing_key: input.signingKey,
      },
    })
    return { uri: resource.uri, alreadyExisted: false }
  } catch (error) {
    if (error instanceof CalendlyError && error.status === 409) {
      return { uri: '', alreadyExisted: true }
    }
    throw error
  }
}

/**
 * Verifies the `Calendly-Webhook-Signature` header (`t=<unix>,v1=<hex hmac>`), where the
 * HMAC-SHA256 is taken over `<t>.<raw body>` with the subscription's signing key.
 */
export function verifyCalendlySignature(
  header: string | null,
  rawBody: string,
  signingKey: string,
  nowMs: number = Date.now(),
  toleranceSeconds = 180,
): boolean {
  if (!header) return false
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const index = part.indexOf('=')
      return [part.slice(0, index).trim(), part.slice(index + 1).trim()]
    }),
  ) as Record<string, string>
  const timestamp = parts.t
  const signature = parts.v1
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > toleranceSeconds) return false

  const expected = createHmac('sha256', signingKey).update(`${timestamp}.${rawBody}`).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signature, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
