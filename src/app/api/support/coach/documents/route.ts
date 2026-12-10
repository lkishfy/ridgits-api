import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { coachForUser } from '@/lib/support/coach-photo'
import { documentsForCoach } from '@/lib/support/documents'
import { errorJson, requireMember } from '@/lib/support/http'

/** A consultant's document inbox. Only consultants get anything back. */
export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const coach = await coachForUser(auth)
    if (!coach) {
      return NextResponse.json({ error: 'Only consultants have documents.', code: 'SUPPORT_NOT_A_COACH' }, { status: 403 })
    }
    return NextResponse.json({ documents: await documentsForCoach(coach) })
  } catch (error) {
    return errorJson(error, 'support/coach/documents')
  }
}
