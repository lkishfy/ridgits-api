import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { connectCalendly, previewCalendly } from '@/lib/support/calendly-connect'
import { coachForUser } from '@/lib/support/coach-photo'
import { disconnectCalendly, getCoach } from '@/lib/support/coaches'
import { errorJson, readJson, requireMember } from '@/lib/support/http'
import { opsCalendlyConnectBodySchema } from '@/lib/support/schemas'
import { enforceRateLimit } from '@/lib/trust-safety/rate-limit'

const notACoach = () =>
  NextResponse.json({ error: 'Only consultants can connect a calendar.', code: 'SUPPORT_NOT_A_COACH' }, { status: 403 })

function status(coach: Awaited<ReturnType<typeof getCoach>>) {
  return {
    connected: coach.calendly.connected,
    accountEmail: coach.calendly.accountEmail,
    eventTypeName: coach.calendly.eventTypeName,
  }
}

/**
 * A consultant connects their own Calendly from the app. Send the token alone to list their
 * event types; send it again with `eventTypeUri` to connect. The token is stored encrypted.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsCalendlyConnectBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    const coach = await coachForUser(auth)
    if (!coach) return notACoach()
    await enforceRateLimit({ bucket: 'support-coach-calendly', identifier: auth.uid, limit: 20, windowSeconds: 60 * 60 })
    if (!body.eventTypeUri) return NextResponse.json(await previewCalendly(body.token))
    await connectCalendly(coach.id, body.token, body.eventTypeUri)
    return NextResponse.json({ calendly: status(await getCoach(coach.id)) })
  } catch (error) {
    return errorJson(error, 'support/coach/calendly')
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const coach = await coachForUser(auth)
    if (!coach) return notACoach()
    await disconnectCalendly(coach.id)
    return NextResponse.json({ calendly: status(await getCoach(coach.id)) })
  } catch (error) {
    return errorJson(error, 'support/coach/calendly')
  }
}
