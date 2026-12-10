import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { isNextResponse, requireRidgitsAuth, requireRidgitsAuthAndAppCheck, type RidgitsAuthContext } from '@/lib/ridgits-auth'
import { isOpsEmail } from '@/lib/support/config'

export function errorJson(error: unknown, context: string): NextResponse {
  const { message, status, code, retryAfterSeconds } = apiErrorResponse(error)
  console.error(`[${context}]`, message)
  return NextResponse.json(
    { error: message, code },
    { status, headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : undefined },
  )
}

export async function readJson(request: NextRequest): Promise<unknown | NextResponse> {
  try {
    return await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
}

/** Signed-in app member (Firebase ID token plus App Check when enforced). */
export async function requireMember(request: NextRequest): Promise<RidgitsAuthContext | NextResponse> {
  return requireRidgitsAuthAndAppCheck(request)
}

/**
 * Ops dashboard access: a verified Firebase sign-in whose email is on `RIDGITS_OPS_EMAILS`.
 * Everyone else gets the same 403, whether or not they are signed in to Ridgits.
 */
export async function requireOps(request: NextRequest): Promise<RidgitsAuthContext | NextResponse> {
  const auth = await requireRidgitsAuth(request)
  if (isNextResponse(auth)) return auth
  if (!auth.emailVerified || !isOpsEmail(auth.email)) {
    return NextResponse.json({ error: 'This account does not have ops access.', code: 'OPS_FORBIDDEN' }, { status: 403 })
  }
  return auth
}
