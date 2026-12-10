import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import {
  createBooking,
  listBookingsForUser,
  listPastBookingsForUser,
  publicBooking,
  publicPastBooking,
} from '@/lib/support/bookings'
import { getSupportCallCredits } from '@/lib/support/credits'
import { errorJson, readJson, requireMember } from '@/lib/support/http'
import { supportBookingBodySchema } from '@/lib/support/schemas'
import { enforceRateLimit } from '@/lib/trust-safety/rate-limit'

export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const [bookings, past] = await Promise.all([listBookingsForUser(auth.uid), listPastBookingsForUser(auth.uid)])
    return NextResponse.json({ bookings: bookings.map(publicBooking), past: past.map(publicPastBooking) })
  } catch (error) {
    return errorJson(error, 'support/bookings')
  }
}

/** Books a call with one call credit. Responds 402 `SUPPORT_CALL_CREDIT_REQUIRED` when the member has none. */
export async function POST(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(supportBookingBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    await enforceRateLimit({
      bucket: 'support-book-uid',
      identifier: auth.uid,
      limit: 20,
      windowSeconds: 60 * 60,
      message: 'You have started too many bookings. Please try again later.',
    })
    const booking = await createBooking(auth, { ...body, timezone: body.timezone ?? 'UTC' })
    return NextResponse.json({ booking: publicBooking(booking), callCredits: await getSupportCallCredits(auth.uid) })
  } catch (error) {
    return errorJson(error, 'support/bookings')
  }
}
