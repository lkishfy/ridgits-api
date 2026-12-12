import { RIDGITS_SUPPORT_EMAIL } from '@/lib/customer-facing-errors'

/** Who Ridgits email comes from. The domain must be verified in Resend. */
export function emailFromAddress(): string {
  return process.env.RIDGITS_EMAIL_FROM?.trim() || 'Ridgits <notifications@ridgits.com>'
}

export type OutgoingEmail = {
  to: string
  subject: string
  html: string
  text: string
  /** One-click unsubscribe link, also sent as the List-Unsubscribe header. */
  unsubscribeUrl: string
}

export type SendEmailResult = { sent: true; id: string | null } | { sent: false; reason: string }

/**
 * Sends one email through Resend's HTTP API. Replies go to support. Never throws: a notification
 * email failing must not fail the poke or quiz attempt that caused it.
 */
export async function sendEmail(email: OutgoingEmail): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey) return { sent: false, reason: 'no_api_key' }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: emailFromAddress(),
        to: [email.to],
        reply_to: RIDGITS_SUPPORT_EMAIL,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: {
          'List-Unsubscribe': `<${email.unsubscribeUrl}>, <mailto:${RIDGITS_SUPPORT_EMAIL}?subject=unsubscribe>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    })
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      console.error('[email] resend refused', response.status, detail)
      return { sent: false, reason: `resend_${response.status}` }
    }
    const body = (await response.json().catch(() => ({}))) as { id?: string }
    return { sent: true, id: body.id ?? null }
  } catch (error) {
    console.error('[email] send failed', error instanceof Error ? error.message : error)
    return { sent: false, reason: 'network' }
  }
}
