import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { listBookingsForCoach } from '@/lib/support/bookings'
import { coachForUser } from '@/lib/support/coach-photo'
import { unsignedRequiredDocuments } from '@/lib/support/documents'
import { errorJson, requireMember } from '@/lib/support/http'

/**
 * Consultant view. A coach signs in to the normal app with the email set on their coach
 * record and gets their upcoming calls; everyone else gets `isCoach: false`.
 */
export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const coach = await coachForUser(auth)
    if (!coach) return NextResponse.json({ isCoach: false, calls: [] })
    const [calls, unsigned] = await Promise.all([listBookingsForCoach(coach.id), unsignedRequiredDocuments(coach.id)])
    return NextResponse.json({
      isCoach: true,
      coachId: coach.id,
      firstName: coach.firstName,
      photoUrl: coach.photoUrl,
      unsignedDocuments: unsigned.length,
      avatarBackgroundHex: coach.avatarBackgroundHex,
      avatarForegroundHex: coach.avatarForegroundHex,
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
