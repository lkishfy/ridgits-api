import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { recordQuizInterest } from '@/lib/email/activity'
import { isNextResponse, requireRidgitsAuthAndAppCheck } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { quizInterestBodySchema } from '@/lib/schemas/ridgits-bodies'
import { enforceRateLimit } from '@/lib/trust-safety/rate-limit'

/** The app calls this when someone opens a member's quiz and that member has not made one. */
export async function POST(request: NextRequest) {
  const auth = await requireRidgitsAuthAndAppCheck(request)
  if (isNextResponse(auth)) return auth

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const body = parseJsonBody(quizInterestBodySchema, rawBody)
  if (body instanceof NextResponse) return body

  try {
    await enforceRateLimit({
      bucket: 'quiz-interest-uid',
      identifier: auth.uid,
      limit: 30,
      windowSeconds: 60 * 60,
    })
    const result = await recordQuizInterest(auth.uid, body.toUserId)
    return NextResponse.json(result)
  } catch (error) {
    const { message, status, code, retryAfterSeconds } = apiErrorResponse(error)
    console.error('[ridgits/quiz-interest]', auth.uid, message)
    return NextResponse.json(
      { error: message, code },
      { status, headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : undefined },
    )
  }
}
