import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { listCoachesWithAvailability } from '@/lib/support/bookings'
import { SUPPORT_CALL_PRODUCT_ID, SUPPORT_PRICE_CENTS, SUPPORT_SESSION_MINUTES } from '@/lib/support/config'
import { getSupportCallCredits } from '@/lib/support/credits'
import { errorJson, requireMember } from '@/lib/support/http'

export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const [coaches, callCredits] = await Promise.all([listCoachesWithAvailability(), getSupportCallCredits(auth.uid)])
    return NextResponse.json({
      priceCents: SUPPORT_PRICE_CENTS,
      durationMinutes: SUPPORT_SESSION_MINUTES,
      productId: SUPPORT_CALL_PRODUCT_ID,
      callCredits,
      coaches,
    })
  } catch (error) {
    return errorJson(error, 'support/coaches')
  }
}
