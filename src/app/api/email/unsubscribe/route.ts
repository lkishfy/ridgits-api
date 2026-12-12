import { NextRequest, NextResponse } from 'next/server'
import { RIDGITS_SUPPORT_EMAIL } from '@/lib/customer-facing-errors'
import { isValidUnsubscribeToken } from '@/lib/email/unsubscribe'
import { updateNotificationPreferences } from '@/lib/push-notifications'

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;background:#F1F0ED;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#0A0A0A;">
<div style="max-width:480px;margin:0 auto;padding:64px 24px;">
<div style="font-weight:600;font-size:20px;margin-bottom:32px;">ridgits</div>
<h1 style="font-weight:400;font-size:32px;line-height:38px;margin:0 0 12px 0;">${title}</h1>
<p style="font-size:16px;line-height:24px;color:#6B6B6B;margin:0;">${body}</p>
</div></body></html>`
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

async function unsubscribe(request: NextRequest): Promise<boolean> {
  const uid = request.nextUrl.searchParams.get('u') ?? ''
  const token = request.nextUrl.searchParams.get('t') ?? ''
  if (!isValidUnsubscribeToken(uid, token)) return false
  await updateNotificationPreferences(uid, { emailActivity: false })
  return true
}

/** The footer link. No sign-in: the signed token proves the request came from that member's email. */
export async function GET(request: NextRequest) {
  try {
    if (await unsubscribe(request)) {
      return page(
        'You’re unsubscribed',
        `You won’t get activity emails from Ridgits any more. Notifications in the app are unchanged. Questions? Write to <a href="mailto:${RIDGITS_SUPPORT_EMAIL}" style="color:#0A0A0A;">${RIDGITS_SUPPORT_EMAIL}</a>.`,
      )
    }
    return page(
      'This link didn’t work',
      `To stop these emails, write to <a href="mailto:${RIDGITS_SUPPORT_EMAIL}" style="color:#0A0A0A;">${RIDGITS_SUPPORT_EMAIL}</a> and we’ll turn them off.`,
      400,
    )
  } catch (error) {
    console.error('[email/unsubscribe]', error instanceof Error ? error.message : error)
    return page(
      'Something went wrong',
      `Please try the link again, or write to <a href="mailto:${RIDGITS_SUPPORT_EMAIL}" style="color:#0A0A0A;">${RIDGITS_SUPPORT_EMAIL}</a>.`,
      500,
    )
  }
}

/** One-click unsubscribe from the mail app's own button (RFC 8058). */
export async function POST(request: NextRequest) {
  try {
    const ok = await unsubscribe(request)
    return NextResponse.json({ ok }, { status: ok ? 200 : 400 })
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
