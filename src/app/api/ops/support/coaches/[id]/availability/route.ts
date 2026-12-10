import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { getCoachAvailability } from '@/lib/support/bookings'
import { getCoach } from '@/lib/support/coaches'
import { errorJson, requireOps } from '@/lib/support/http'

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    const coach = await getCoach(id)
    return NextResponse.json({ slots: await getCoachAvailability(coach, { fresh: true }) })
  } catch (error) {
    return errorJson(error, 'ops/support/availability')
  }
}
