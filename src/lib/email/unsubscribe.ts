import { createHash, createHmac, timingSafeEqual } from 'crypto'
import { supportPublicBaseUrl } from '@/lib/support/config'

/**
 * Key for signing unsubscribe links. `RIDGITS_EMAIL_SECRET` when set; otherwise derived from the
 * Firebase service key, which every deployment already has, so links work with no extra setup.
 */
function signingKey(): Buffer {
  const secret = process.env.RIDGITS_EMAIL_SECRET?.trim() || process.env.FIREBASE_PRIVATE_KEY?.trim()
  if (!secret) throw new Error('No secret available to sign email links')
  return createHash('sha256').update(`ridgits-email-unsubscribe:${secret}`).digest()
}

export function unsubscribeToken(uid: string): string {
  return createHmac('sha256', signingKey()).update(uid).digest('base64url')
}

export function isValidUnsubscribeToken(uid: string, token: string): boolean {
  if (!uid || !token) return false
  const expected = Buffer.from(unsubscribeToken(uid))
  const given = Buffer.from(token)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** The link in every email's footer. It needs no sign-in: the token proves it came from the email. */
export function unsubscribeUrl(uid: string): string {
  const params = new URLSearchParams({ u: uid, t: unsubscribeToken(uid) })
  return `${supportPublicBaseUrl()}/api/email/unsubscribe?${params.toString()}`
}
