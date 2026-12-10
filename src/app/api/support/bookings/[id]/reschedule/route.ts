import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { getBooking, publicBooking, rescheduleBooking } from '@/lib/support/bookings'
import { errorJson, readJson, requireMember } from '@/lib/support/http'
import { supportRescheduleBodySchema } from '@/lib/support/schemas'
import { enforceRateLimit } from '@/lib/trust-safety/rate-limit'

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(supportRescheduleBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    const booking = await getBooking(id)
    if (booking.uid !== auth.uid) {
      return NextResponse.json({ error: 'That booking was not found.', code: 'SUPPORT_BOOKING_NOT_FOUND' }, { status: 404 })
    }
    await enforceRateLimit({
      bucket: 'support-reschedule-uid',
      identifier: auth.uid,
      limit: 10,
      windowSeconds: 24 * 60 * 60,
      message: 'You have moved this call too many times today. Please try again tomorrow.',
    })
    const moved = await rescheduleBooking(booking, body.startTime, 'member')
    return NextResponse.json({ booking: publicBooking(moved) })
  } catch (error) {
    return errorJson(error, 'support/reschedule')
  }
}
