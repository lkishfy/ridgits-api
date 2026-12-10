import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { listAllBookings } from '@/lib/support/bookings'
import { isDeepgramConfigured, isLiveKitConfigured, isRecordingConfigured } from '@/lib/support/calls'
import { listCoaches } from '@/lib/support/coaches'
import { listSupportRefunds } from '@/lib/support/credits'
import { documentsWithSignatures } from '@/lib/support/documents'
import { SUPPORT_CALL_PRODUCT_ID, SUPPORT_PRICE_CENTS, SUPPORT_SESSION_MINUTES, calendlyInviteeEmailOverride } from '@/lib/support/config'
import { errorJson, requireOps } from '@/lib/support/http'
import { isSupportSecretsConfigured } from '@/lib/support/secrets'

/** Everything the ops dashboard shows: coaches, bookings and setup checks. */
export async function GET(request: NextRequest) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  try {
    const [coaches, bookings, refunds, documents] = await Promise.all([
      listCoaches(),
      listAllBookings(),
      listSupportRefunds(),
      documentsWithSignatures(),
    ])
    return NextResponse.json({
      viewer: auth.email,
      priceCents: SUPPORT_PRICE_CENTS,
      durationMinutes: SUPPORT_SESSION_MINUTES,
      coaches,
      bookings,
      refunds,
      documents,
      setup: {
        productId: SUPPORT_CALL_PRODUCT_ID,
        tokenEncryption: isSupportSecretsConfigured(),
        calendlyWebhook: Boolean(process.env.CALENDLY_WEBHOOK_SIGNING_KEY?.trim()),
        calls: isLiveKitConfigured(),
        recording: isRecordingConfigured(),
        transcripts: isDeepgramConfigured(),
        inviteeEmailOverride: calendlyInviteeEmailOverride(),
      },
    })
  } catch (error) {
    return errorJson(error, 'ops/support')
  }
}
