import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { listBookingsForCoach } from '@/lib/support/bookings'
import { listCoaches } from '@/lib/support/coaches'
import { errorJson, requireMember } from '@/lib/support/http'

/**
 * Consultant view. A coach signs in to the normal app with the email set on their coach
 * record and gets their upcoming calls; everyone else gets `isCoach: false`.
 */
export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const email = auth.emailVerified ? auth.email?.toLowerCase() : null
    const coach = email ? (await listCoaches()).find((candidate) => candidate.coachEmail === email) : undefined
    if (!coach) return NextResponse.json({ isCoach: false, calls: [] })
    const calls = await listBookingsForCoach(coach.id)
    return NextResponse.json({
      isCoach: true,
      coachId: coach.id,
      firstName: coach.firstName,
      calls: calls.map((call) => ({
        id: call.id,
        memberName: call.userName,
        startTime: call.startTime,
        endTime: call.endTime,
        status: call.status,
      })),
    })
  } catch (error) {
    return errorJson(error, 'support/coach')
  }
}
