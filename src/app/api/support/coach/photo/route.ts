import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { coachForUser, removeCoachPhoto, setCoachPhoto } from '@/lib/support/coach-photo'
import { errorJson, readJson, requireMember } from '@/lib/support/http'
import { enforceRateLimit } from '@/lib/trust-safety/rate-limit'

const bodySchema = z.object({ imageBase64: z.string().min(100).max(5_000_000) })

const notACoach = () =>
  NextResponse.json({ error: 'Only coaches can change a coach photo.', code: 'SUPPORT_NOT_A_COACH' }, { status: 403 })

/** A coach sets or replaces the photo on their own Support card. */
export async function POST(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(bodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    const coach = await coachForUser(auth)
    if (!coach) return notACoach()
    await enforceRateLimit({ bucket: 'support-coach-photo', identifier: auth.uid, limit: 20, windowSeconds: 60 * 60 })
    return NextResponse.json({ photoUrl: await setCoachPhoto(coach, body.imageBase64) })
  } catch (error) {
    return errorJson(error, 'support/coach/photo')
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const coach = await coachForUser(auth)
    if (!coach) return notACoach()
    await removeCoachPhoto(coach)
    return NextResponse.json({ photoUrl: null })
  } catch (error) {
    return errorJson(error, 'support/coach/photo')
  }
}
