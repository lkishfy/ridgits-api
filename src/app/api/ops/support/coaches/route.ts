import { NextRequest, NextResponse } from 'next/server'
import { ApiError } from '@/lib/api-errors'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { coachIdFromName, listCoaches, updateCoachProfile } from '@/lib/support/coaches'
import { errorJson, readJson, requireOps } from '@/lib/support/http'
import { opsCoachCreateBodySchema } from '@/lib/support/schemas'

/** Adds a coach. New coaches start hidden until they are connected to Calendly and switched on. */
export async function POST(request: NextRequest) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsCoachCreateBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    const id = coachIdFromName(body.firstName)
    const existing = await listCoaches()
    if (existing.some((coach) => coach.id === id)) {
      throw new ApiError('A coach with that name already exists.', 409, 'SUPPORT_COACH_EXISTS')
    }
    const coach = await updateCoachProfile(id, {
      firstName: body.firstName,
      bio: body.bio ?? '',
      active: false,
      order: existing.length + 1,
    })
    return NextResponse.json({ coach })
  } catch (error) {
    return errorJson(error, 'ops/support/coaches')
  }
}
