import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { connectCalendly, previewCalendly } from '@/lib/support/calendly-connect'
import { disconnectCalendly, getCoach } from '@/lib/support/coaches'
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
    if (!body.eventTypeUri) return NextResponse.json(await previewCalendly(body.token))
    const webhook = await connectCalendly(id, body.token, body.eventTypeUri)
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
