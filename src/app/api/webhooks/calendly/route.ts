import { NextRequest, NextResponse } from 'next/server'
import { handleCalendlyInviteeCanceled } from '@/lib/support/bookings'
import { verifyCalendlySignature } from '@/lib/support/calendly'

export const maxDuration = 60

/** Calendly tells us when a coach's event is canceled or moved outside the app. */
export async function POST(request: NextRequest) {
  const signingKey = process.env.CALENDLY_WEBHOOK_SIGNING_KEY?.trim()
  if (!signingKey) {
    console.error('[calendly webhook] CALENDLY_WEBHOOK_SIGNING_KEY is not configured')
    return NextResponse.json({ error: 'Webhook signing key not configured' }, { status: 500 })
  }
  const rawBody = await request.text()
  if (!verifyCalendlySignature(request.headers.get('Calendly-Webhook-Signature'), rawBody, signingKey)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    const event = JSON.parse(rawBody) as { event?: string; payload?: Record<string, unknown> }
    if (event.event === 'invitee.canceled' && event.payload) {
      const result = await handleCalendlyInviteeCanceled(event.payload)
      return NextResponse.json({ received: true, result })
    }
    return NextResponse.json({ received: true, result: 'ignored' })
  } catch (error) {
    console.error('[calendly webhook] handling failed', error)
    return NextResponse.json({ error: 'Handling failed' }, { status: 500 })
  }
}
