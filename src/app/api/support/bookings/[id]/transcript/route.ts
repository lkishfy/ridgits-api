import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { getBooking } from '@/lib/support/bookings'
import { getTranscript } from '@/lib/support/calls'
import { errorJson, requireMember } from '@/lib/support/http'

/** The transcript of a member's own call. Nobody else's call can be read this way. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    const booking = await getBooking(id)
    if (booking.uid !== auth.uid) {
      return NextResponse.json({ error: 'That call was not found.', code: 'SUPPORT_BOOKING_NOT_FOUND' }, { status: 404 })
    }
    const transcript = await getTranscript(id)
    if (!transcript) {
      return NextResponse.json({ error: 'The transcript for this call is not ready yet.', code: 'SUPPORT_TRANSCRIPT_NOT_READY' }, { status: 404 })
    }
    return NextResponse.json({
      coachFirstName: booking.coachFirstName,
      startTime: booking.startTime,
      durationSeconds: transcript.durationSeconds,
      lines: transcript.utterances.map((line) => ({ speaker: line.speaker, start: line.start, text: line.text })),
      text: transcript.text,
    })
  } catch (error) {
    return errorJson(error, 'support/bookings/transcript')
  }
}
