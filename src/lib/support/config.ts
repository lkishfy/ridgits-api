/** Situationship Support: one fixed offer, a 30-minute audio call. */
export const SUPPORT_SESSION_MINUTES = 30
export const SUPPORT_PRICE_CENTS = 9499
export const SUPPORT_CURRENCY = 'usd'
/** How far ahead the app shows availability. Calendly allows at most 31 days per request. */
export const SUPPORT_AVAILABILITY_DAYS = 14
/** Consumable App Store product. One purchase is one call credit. */
export const SUPPORT_CALL_PRODUCT_ID = 'RidgitsSupportCall30'

function parseEmailList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )
}

/** Ops dashboard allowlist from `RIDGITS_OPS_EMAILS` (comma-separated). Empty means nobody. */
export function isOpsEmail(email: string | null | undefined): boolean {
  if (!email?.trim()) return false
  return parseEmailList(process.env.RIDGITS_OPS_EMAILS).has(email.trim().toLowerCase())
}

export function supportPublicBaseUrl(): string {
  const configured = process.env.RIDGITS_API_PUBLIC_URL?.trim()
  return (configured || 'https://ridgits-api.vercel.app').replace(/\/+$/, '')
}

/** When set, Calendly invitations go to this address instead of the member's own email. */
export function calendlyInviteeEmailOverride(): string | null {
  return process.env.SUPPORT_CALENDLY_INVITEE_EMAIL?.trim() || null
}
