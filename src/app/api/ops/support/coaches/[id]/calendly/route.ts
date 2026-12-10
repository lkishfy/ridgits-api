import { NextRequest, NextResponse } from 'next/server'
import { ApiError } from '@/lib/api-errors'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { CalendlyError, createCalendlyWebhook, getCalendlyUser, listCalendlyEventTypes } from '@/lib/support/calendly'
import { disconnectCalendly, getCoach, markCalendlyWebhookRegistered, saveCalendlyConnection } from '@/lib/support/coaches'
import { SUPPORT_SESSION_MINUTES, supportPublicBaseUrl } from '@/lib/support/config'
import { errorJson, readJson, requireOps } from '@/lib/support/http'
import { opsCalendlyConnectBodySchema } from '@/lib/support/schemas'

/**
 * Connects a coach's Calendly. Call once with just the coach's personal access token to list
 * their event types, then again with the chosen `eventTypeUri` to save the connection.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsCalendlyConnectBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    await getCoach(id)
    let account: Awaited<ReturnType<typeof getCalendlyUser>>
    try {
      account = await getCalendlyUser(body.token)
    } catch (error) {
      if (error instanceof CalendlyError && error.status === 401) {
        throw new ApiError('Calendly did not accept that token. Check it was copied in full.', 400, 'CALENDLY_TOKEN_INVALID')
      }
      throw error
    }
    const eventTypes = await listCalendlyEventTypes(body.token, account.uri)

    if (!body.eventTypeUri) {
      return NextResponse.json({
        account: { name: account.name, email: account.email, timezone: account.timezone },
        expectedMinutes: SUPPORT_SESSION_MINUTES,
        eventTypes,
      })
    }

    const eventType = eventTypes.find((candidate) => candidate.uri === body.eventTypeUri)
    if (!eventType) {
      throw new ApiError('That event type does not belong to this Calendly account.', 400, 'CALENDLY_EVENT_TYPE_INVALID')
    }
    await saveCalendlyConnection(id, {
      token: body.token,
      userUri: account.uri,
      organization: account.organization,
      accountEmail: account.email,
      eventTypeUri: eventType.uri,
      eventTypeName: eventType.name,
    })

    let webhook: 'registered' | 'skipped' | 'failed' = 'skipped'
    const signingKey = process.env.CALENDLY_WEBHOOK_SIGNING_KEY?.trim()
    if (signingKey) {
      try {
        await createCalendlyWebhook(body.token, {
          url: `${supportPublicBaseUrl()}/api/webhooks/calendly`,
          organization: account.organization,
          user: account.uri,
          signingKey,
        })
        await markCalendlyWebhookRegistered(id)
        webhook = 'registered'
      } catch (error) {
        console.error('[ops/calendly] webhook registration failed', id, error)
        webhook = 'failed'
      }
    }
    return NextResponse.json({ coach: await getCoach(id), webhook })
  } catch (error) {
    return errorJson(error, 'ops/support/calendly')
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    await getCoach(id)
    await disconnectCalendly(id)
    return NextResponse.json({ coach: await getCoach(id) })
  } catch (error) {
    return errorJson(error, 'ops/support/calendly')
  }
}
