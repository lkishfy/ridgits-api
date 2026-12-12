export const RIDGITS_BUNDLE_ID = process.env.APP_STORE_BUNDLE_ID ?? 'com.ridgits.app'

/** Non-renewing yearly nearby access — $29.99 */
export const NEARBY_YEARLY_PRODUCT_ID = 'RidgitsNearbyYear2999'

/** Matches closer than this are hidden for free users (iOS / native clients). */
export const CLOSE_MATCHES_THRESHOLD_MILES = 30

/** Ridgits+ minimum search radius (mi). */
export const PLUS_MIN_RADIUS_MILES = 10

/** Ridgits Premium unlocks the 0 mi (metro) preset. */
export const PREMIUM_RADIUS_PRESET_MILES = [0] as const

/** Free members on iOS search from 30 to 250 miles (closer radii require Ridgits+). */
export const UNSUBSCRIBED_MIN_RADIUS_MILES = 30

export const MAX_NEARBY_RADIUS_MILES = 250

/** Quick-select radius chips (mi). Tier rules gate which values are selectable. */
export const RADIUS_PRESET_MILES = [0, 10, 25, 30, 50, 250] as const

export function canAccessMetroSearch(
  tier: string | null | undefined,
  hasNearbyAccess: boolean,
): boolean {
  if (!hasNearbyAccess) return false
  return tier === 'premium' || tier === 'ultra'
}

export function isMetroRadiusPreset(radiusMiles: number): boolean {
  return radiusMiles === 0
}

export function nearbySearchMinRadiusMiles(tier: string | null | undefined): number {
  switch (tier) {
    case 'plus':
      return PLUS_MIN_RADIUS_MILES
    case 'premium':
    case 'ultra':
      return 0
    default:
      return UNSUBSCRIBED_MIN_RADIUS_MILES
  }
}

export function nearbySearchMinRadiusMilesForAccess(
  tier: string | null | undefined,
  hasNearbyAccess: boolean,
): number {
  if (!hasNearbyAccess) return UNSUBSCRIBED_MIN_RADIUS_MILES
  return nearbySearchMinRadiusMiles(tier)
}

export function isRadiusLockedForAccess(
  radiusMiles: number,
  tier: string | null | undefined,
  hasNearbyAccess: boolean,
): boolean {
  if (isMetroRadiusPreset(radiusMiles)) {
    return !canAccessMetroSearch(tier, hasNearbyAccess)
  }
  return radiusMiles < nearbySearchMinRadiusMilesForAccess(tier, hasNearbyAccess)
}

export function nearbyCloseMatchFloorMiles(
  tier: string | null | undefined,
  hasNearbyAccess: boolean,
): number {
  if (!hasNearbyAccess) return CLOSE_MATCHES_THRESHOLD_MILES
  switch (tier) {
    case 'plus':
      return PLUS_MIN_RADIUS_MILES
    case 'premium':
    case 'ultra':
      return 0
    default:
      return CLOSE_MATCHES_THRESHOLD_MILES
  }
}

/** Web: nearby search is free for all users (10–250 mi); metro still tier-gated. */
export function webNearbySearchMinRadiusMiles(tier: string | null | undefined): number {
  return nearbySearchMinRadiusMiles(tier === 'premium' || tier === 'ultra' ? tier : 'plus')
}

export function webNearbyCloseMatchFloorMiles(tier: string | null | undefined): number {
  return tier === 'premium' || tier === 'ultra' ? 0 : PLUS_MIN_RADIUS_MILES
}

/** @deprecated Use CLOSE_MATCHES_THRESHOLD_MILES */
export const FREE_NEARBY_RADIUS_MILES = CLOSE_MATCHES_THRESHOLD_MILES

/** @deprecated */
export const NEARBY_PREVIEW_RADIUS_MILES = CLOSE_MATCHES_THRESHOLD_MILES

/** All 10 archetype packs — $49.99 */
export const ARCHETYPE_BUNDLE_PRODUCT_ID = 'RidgitsArchetypeBundle5000'

export const ARCHETYPE_PACK_PRODUCT_IDS: Record<string, string> = {
  situationship: 'RidgitsPackSituationship999',
  'self-sabotage': 'RidgitsPackSelfSabotage999',
  'social-battery': 'RidgitsPackSocialBattery999',
  messaging: 'RidgitsPackMessaging999',
  boundaries: 'RidgitsPackBoundaries999',
  attraction: 'RidgitsPackAttraction999',
  'desire-logic': 'RidgitsPackDesireLogic999',
  'dealbreaker-map': 'RidgitsPackDealbreakerMap999',
  'identity-performance': 'RidgitsPackIdentityPerformance999',
}

export const ARCHETYPE_PACK_IDS = new Set(Object.keys(ARCHETYPE_PACK_PRODUCT_IDS))

export const PRODUCT_TO_PACK_ID = Object.fromEntries(
  Object.entries(ARCHETYPE_PACK_PRODUCT_IDS).map(([packId, productId]) => [productId, packId]),
) as Record<string, string>

/** Auto-renewable membership subscriptions — App Store "Yearly" group + legacy SKUs */
/**
 * `plan` marks a product that is more than its tier. Ridgits Ultimate is the Ultra tier, so every
 * existing Ultra check on the API, the website and the app keeps working, plus the `ultimate`
 * plan, which adds its own badge and one Situationship Support call each billing month.
 */
export type RidgitsMembership = {
  tier: 'plus' | 'premium' | 'ultra'
  billing: 'monthly' | 'yearly'
  plan?: 'ultimate'
}

export const SUBSCRIPTION_PRODUCT_IDS: Record<string, RidgitsMembership> = {
  /** Ridgits Ultimate — $69.99/month. */
  Ultimate: { tier: 'ultra', billing: 'monthly', plan: 'ultimate' },
  Plus: { tier: 'plus', billing: 'yearly' },
  Premium: { tier: 'premium', billing: 'yearly' },
  Ultra: { tier: 'ultra', billing: 'yearly' },
  RidgitsPlusMonthly999: { tier: 'plus', billing: 'monthly' },
  RidgitsPlusYearly6000: { tier: 'plus', billing: 'yearly' },
  RidgitsPremiumMonthly1499: { tier: 'premium', billing: 'monthly' },
  RidgitsPremiumYearly9900: { tier: 'premium', billing: 'yearly' },
  RidgitsUltraMonthly1999: { tier: 'ultra', billing: 'monthly' },
  RidgitsUltraYearly9900: { tier: 'ultra', billing: 'yearly' },
  RidgitsUltraYearly14900: { tier: 'ultra', billing: 'yearly' },
}

/** The plan a product carries on top of its tier, if any. */
export function subscriptionPlanForProduct(productId: unknown): 'ultimate' | null {
  return SUBSCRIPTION_PRODUCT_IDS[String(productId ?? '').trim()]?.plan ?? null
}

/** Call credits included with each billing period of a product. */
export function includedSupportCallsForProduct(productId: unknown): number {
  return subscriptionPlanForProduct(productId) === 'ultimate' ? 1 : 0
}

export const MEMBERSHIP_PRODUCT_IDS = new Set(Object.keys(SUBSCRIPTION_PRODUCT_IDS))

export const TIER_RANK: Record<string, number> = {
  free: 0,
  plus: 1,
  premium: 2,
  ultra: 3,
}

export const NEARBY_PRODUCT_IDS = new Set([NEARBY_YEARLY_PRODUCT_ID])

/** Consumable poke packs — credits added to `users.pokeCreditBalance`. */
export const POKE_PACK_PRODUCT_IDS: Record<string, number> = {
  RidgitsPokes5Pack: 5,
  RidgitsPokes10Pack: 10,
  RidgitsPokes25Pack: 25,
}

export const POKE_PACK_PRODUCT_ID_SET = new Set(Object.keys(POKE_PACK_PRODUCT_IDS))

/** Consumable Situationship Support calls — credits added to the server-only `supportCallCredits` collection. */
export const SUPPORT_CALL_PRODUCT_IDS: Record<string, number> = {
  RidgitsSupportCall30: 1,
}

export const SUPPORTED_IAP_PRODUCT_IDS = new Set([
  NEARBY_YEARLY_PRODUCT_ID,
  ARCHETYPE_BUNDLE_PRODUCT_ID,
  ...Object.values(ARCHETYPE_PACK_PRODUCT_IDS),
  ...MEMBERSHIP_PRODUCT_IDS,
  ...POKE_PACK_PRODUCT_ID_SET,
  ...Object.keys(SUPPORT_CALL_PRODUCT_IDS),
])
