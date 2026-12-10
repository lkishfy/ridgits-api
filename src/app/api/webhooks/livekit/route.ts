import { NextRequest, NextResponse } from 'next/server'
import { handleLiveKitEvent, parseLiveKitWebhook } from '@/lib/support/calls'

// Transcribing a 30-minute recording happens inside this request.
export const maxDuration = 300

/** LiveKit tells us who joined, when the room closed, and when the recording is saved. */
export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  let event: Awaited<ReturnType<typeof parseLiveKitWebhook>>
  try {
    event = await parseLiveKitWebhook(rawBody, request.headers.get('Authorization'))
  } catch (error) {
    console.error('[livekit webhook] verification failed', error)
    return NextResponse.json({ error: 'Invalid webhook' }, { status: 400 })
  }
  try {
    return NextResponse.json({ received: true, result: await handleLiveKitEvent(event) })
  } catch (error) {
    console.error('[livekit webhook] handling failed', error)
    return NextResponse.json({ error: 'Handling failed' }, { status: 500 })
  }
}
