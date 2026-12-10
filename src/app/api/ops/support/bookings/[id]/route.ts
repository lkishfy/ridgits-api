import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { getBooking, opsAllowReschedule, opsCancelBooking, opsSetOutcome, rescheduleBooking } from '@/lib/support/bookings'
import { errorJson, readJson, requireOps } from '@/lib/support/http'
import { opsBookingActionBodySchema } from '@/lib/support/schemas'

/** Ops actions on one booking: move it, cancel it, reopen it for rescheduling, or record the outcome. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsBookingActionBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    console.log('[ops/support/bookings]', auth.email, body.action, id)
    switch (body.action) {
      case 'reschedule':
        return NextResponse.json({ booking: await rescheduleBooking(await getBooking(id), body.startTime, 'ops') })
      case 'cancel':
        return NextResponse.json({ booking: await opsCancelBooking(id, body.reason ?? '', body.returnCredit === true) })
      case 'allow_reschedule':
        return NextResponse.json({ booking: await opsAllowReschedule(id) })
      case 'mark':
        return NextResponse.json({ booking: await opsSetOutcome(id, body.outcome) })
    }
  } catch (error) {
    return errorJson(error, 'ops/support/bookings/id')
  }
}
