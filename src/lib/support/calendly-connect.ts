import { ApiError } from '@/lib/api-errors'
import { CalendlyError, createCalendlyWebhook, getCalendlyUser, listCalendlyEventTypes } from '@/lib/support/calendly'
import { markCalendlyWebhookRegistered, saveCalendlyConnection } from '@/lib/support/coaches'
import { SUPPORT_SESSION_MINUTES, supportPublicBaseUrl } from '@/lib/support/config'

/** Shared by the ops dashboard and the consultant's own app: both connect a calendar the same way. */

/** Turns Calendly's refusals into something a consultant can act on. */
export function explainCalendlyError(error: unknown): unknown {
  if (!(error instanceof CalendlyError)) return error
  if (error.status === 401) {
    return new ApiError('Calendly did not accept that token. Check it was copied in full.', 400, 'CALENDLY_TOKEN_INVALID')
  }
  if (error.status === 403 && (error.requiredScopes.length > 0 || /scope/i.test(error.message))) {
    const missing = error.requiredScopes.length > 0 ? ` (it needs ${error.requiredScopes.join(', ')})` : ''
    return new ApiError(
      `That Calendly token is missing permissions${missing}. In Calendly, create a new personal access token with every permission ticked, then paste it here.`,
      400,
      'CALENDLY_TOKEN_SCOPES',
    )
  }
  return error
}

async function lookUp(token: string) {
  try {
    const account = await getCalendlyUser(token)
    return { account, eventTypes: await listCalendlyEventTypes(token, account.uri) }
  } catch (error) {
    throw explainCalendlyError(error)
  }
}

/** Step one: check the token and list the account's event types so one can be chosen. */
export async function previewCalendly(token: string) {
  const { account, eventTypes } = await lookUp(token)
  return {
    account: { name: account.name, email: account.email, timezone: account.timezone },
    expectedMinutes: SUPPORT_SESSION_MINUTES,
    eventTypes,
  }
}

/** Step two: save the connection for the chosen event type and ask Calendly to send cancellation notices. */
export async function connectCalendly(coachId: string, token: string, eventTypeUri: string): Promise<'registered' | 'skipped' | 'failed'> {
  const { account, eventTypes } = await lookUp(token)
  const eventType = eventTypes.find((candidate) => candidate.uri === eventTypeUri)
  if (!eventType) {
    throw new ApiError('That event type does not belong to this Calendly account.', 400, 'CALENDLY_EVENT_TYPE_INVALID')
  }
  if (eventType.durationMinutes !== SUPPORT_SESSION_MINUTES) {
    throw new ApiError(
      `Pick a ${SUPPORT_SESSION_MINUTES}-minute event type. “${eventType.name}” is ${eventType.durationMinutes} minutes.`,
      400,
      'CALENDLY_EVENT_TYPE_WRONG_LENGTH',
    )
  }
  await saveCalendlyConnection(coachId, {
    token,
    userUri: account.uri,
    organization: account.organization,
    accountEmail: account.email,
    eventTypeUri: eventType.uri,
    eventTypeName: eventType.name,
  })

  const signingKey = process.env.CALENDLY_WEBHOOK_SIGNING_KEY?.trim()
  if (!signingKey) return 'skipped'
  try {
    await createCalendlyWebhook(token, {
      url: `${supportPublicBaseUrl()}/api/webhooks/calendly`,
      organization: account.organization,
      user: account.uri,
      signingKey,
    })
    await markCalendlyWebhookRegistered(coachId)
    return 'registered'
  } catch (error) {
    console.error('[calendly-connect] webhook registration failed', coachId, error)
    return 'failed'
  }
}
