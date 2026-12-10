import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { coachMayReadTranscript, getBooking } from '@/lib/support/bookings'
import { getTranscript } from '@/lib/support/calls'
import { coachForUser } from '@/lib/support/coach-photo'
import { errorJson, requireMember } from '@/lib/support/http'

/**
 * The transcript of a call, for the consultant who took it. Members cannot read transcripts,
 * including those of their own calls, and a consultant cannot read another consultant's.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const notFound = () =>
    NextResponse.json({ error: 'That call was not found.', code: 'SUPPORT_BOOKING_NOT_FOUND' }, { status: 404 })
  try {
    const coach = await coachForUser(auth)
    if (!coach) return notFound()
    const booking = await getBooking(id)
    if (!coachMayReadTranscript(booking, coach.id)) return notFound()
    const transcript = await getTranscript(id)
    if (!transcript) {
      return NextResponse.json({ error: 'The transcript for this call is not ready yet.', code: 'SUPPORT_TRANSCRIPT_NOT_READY' }, { status: 404 })
    }
    return NextResponse.json({
      memberName: booking.userName,
      startTime: booking.startTime,
      durationSeconds: transcript.durationSeconds,
      lines: transcript.utterances.map((line) => ({ speaker: line.speaker, start: line.start, text: line.text })),
      text: transcript.text,
    })
  } catch (error) {
    return errorJson(error, 'support/bookings/transcript')
  }
}
