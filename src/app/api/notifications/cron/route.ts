import { NextRequest, NextResponse } from 'next/server'
import { runEngagementCron } from '@/lib/engagement/cron'
import { sendSupportCallReminders } from '@/lib/support/notifications'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 })
  }

  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await runEngagementCron()
    // Call reminders are separate so a failure here never blocks the engagement job's result.
    let supportCalls: { reminded: number } | { error: string }
    try {
      supportCalls = await sendSupportCallReminders()
    } catch (error) {
      console.error('[notifications/cron] support reminders', error)
      supportCalls = { error: 'failed' }
    }
    return NextResponse.json({ ok: true, result, supportCalls })
  } catch (error) {
    console.error('[notifications/cron]', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Cron failed' },
      { status: 500 },
    )
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
