import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { isNextResponse, requireRidgitsAuthAndAppCheck } from '@/lib/ridgits-auth'
import { findNearbyMatches } from '@/lib/matching/nearby'
import { isRidgitsBypassEmail } from '@/lib/ridgits-bypass'
import {
  CLOSE_MATCHES_THRESHOLD_MILES,
  MAX_NEARBY_RADIUS_MILES,
  UNSUBSCRIBED_MIN_RADIUS_MILES,
  canAccessMetroSearch,
  isMetroRadiusPreset,
  nearbyCloseMatchFloorMiles,
  nearbySearchMinRadiusMiles,
  webNearbyCloseMatchFloorMiles,
  webNearbySearchMinRadiusMiles,
} from '@/lib/ridgits-products'
import { getNearbyAccess } from '@/lib/ridgits-subscription'
import { repairStaleMembershipTier } from '@/lib/subscription-badge'
import { requireVerifiedEmail } from '@/lib/trust-safety/email-verification'
import { applyWebCors, isRidgitsWebClient, publicApiCorsHeaders, webCorsJson } from '@/lib/trust-safety/cors'

export const maxDuration = 300

function readDistanceMiles(match: Record<string, unknown>): number {
  if (typeof match.distance === 'number') return match.distance
  if (typeof match.distanceMiles === 'number') return match.distanceMiles
  return 0
}

async function runNearbySearch(
  uid: string,
  requested: number,
  minCompatibility: number,
  options: {
    tier: string
    hasNearbyAccess: boolean
    minRadius: number
    floor: number
    reviewBypass: boolean
  },
) {
  const metroSearch = isMetroRadiusPreset(requested)
  if (metroSearch && !canAccessMetroSearch(options.tier, options.hasNearbyAccess)) {
    return {
      error: 'Metro area search requires Ridgits Premium or Ultra.',
      status: 403 as const,
    }
  }

  const maxDistance = metroSearch
    ? 0
    : Math.min(Math.max(requested, options.minRadius), MAX_NEARBY_RADIUS_MILES)
  const includeCloseInResults = options.floor === 0
  const { matches, closeMatchCount, closeMatches } = await findNearbyMatches(
    uid,
    maxDistance,
    minCompatibility,
    {
      includeCloseCount: options.floor > 0,
      includeCloseMatchesInResults: includeCloseInResults,
      closeMatchMetroOnly: options.tier === 'plus',
      reviewBypass: options.reviewBypass,
    },
  )
  const filtered =
    options.floor > 0
      ? matches.filter((match) => {
          const miles = readDistanceMiles(match as Record<string, unknown>)
          return miles >= options.floor
        })
      : matches

  return { matches: filtered, closeMatchCount, closeMatches }
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: publicApiCorsHeaders(request),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireRidgitsAuthAndAppCheck(request)
  if (isNextResponse(auth)) return applyWebCors(auth, request)

  let body: {
    maxDistance?: number
    minCompatibility?: number
    previewCloseMatches?: boolean
  } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const minCompatibility =
    typeof body.minCompatibility === 'number' ? body.minCompatibility : 5

  try {
    const [, access] = await Promise.all([
      isRidgitsBypassEmail(auth.email) ? undefined : requireVerifiedEmail(auth.uid),
      repairStaleMembershipTier(auth.uid).then(() => getNearbyAccess(auth.uid, auth.email)),
    ])
    const requested =
      typeof body.maxDistance === 'number'
        ? body.maxDistance
        : 50

    const reviewBypass = isRidgitsBypassEmail(auth.email)
    const fromWeb = isRidgitsWebClient(request)

    if (body.previewCloseMatches) {
      const previewRadius =
        typeof body.maxDistance === 'number'
          ? Math.min(Math.max(body.maxDistance, 0), MAX_NEARBY_RADIUS_MILES)
          : CLOSE_MATCHES_THRESHOLD_MILES
      const { closeMatchCount, closeMatches } = await findNearbyMatches(
        auth.uid,
        previewRadius,
        minCompatibility,
        { closeCountOnly: true, reviewBypass },
      )
      return webCorsJson(request, { matches: [], closeMatchCount, closeMatches })
    }

    // Web: nearby search is free for all logged-in users (10–250 mi).
    if (fromWeb) {
      const tier = access.hasNearbyAccess ? (access.subscriptionTier ?? 'free') : 'free'
      const result = await runNearbySearch(auth.uid, requested, minCompatibility, {
        tier,
        hasNearbyAccess: access.hasNearbyAccess,
        minRadius: webNearbySearchMinRadiusMiles(tier),
        floor: webNearbyCloseMatchFloorMiles(tier),
        reviewBypass,
      })
      if ('error' in result) {
        return webCorsJson(request, { error: result.error }, { status: result.status })
      }
      return webCorsJson(request, result)
    }

    // iOS / native: subscription tier gates nearby radius (unchanged).
    if (access.hasNearbyAccess) {
      const tier = access.subscriptionTier ?? 'free'
      const result = await runNearbySearch(auth.uid, requested, minCompatibility, {
        tier,
        hasNearbyAccess: true,
        minRadius: nearbySearchMinRadiusMiles(tier),
        floor: nearbyCloseMatchFloorMiles(tier, true),
        reviewBypass,
      })
      if ('error' in result) {
        return webCorsJson(request, { error: result.error }, { status: result.status })
      }
      return webCorsJson(request, result)
    }

    const maxDistance = Math.min(
      Math.max(requested, UNSUBSCRIBED_MIN_RADIUS_MILES),
      MAX_NEARBY_RADIUS_MILES,
    )
    const { matches: allMatches, closeMatchCount, closeMatches } = await findNearbyMatches(
      auth.uid,
      maxDistance,
      minCompatibility,
      { includeCloseCount: true, reviewBypass },
    )
    const matches = allMatches.filter((match) => {
      const miles = readDistanceMiles(match as Record<string, unknown>)
      return miles >= CLOSE_MATCHES_THRESHOLD_MILES
    })

    return webCorsJson(request, { matches, closeMatchCount, closeMatches })
  } catch (error) {
    const { message, status } = apiErrorResponse(error)
    console.error('[matches/nearby]', auth.uid, message)
    return webCorsJson(request, { error: message }, { status })
  }
}
