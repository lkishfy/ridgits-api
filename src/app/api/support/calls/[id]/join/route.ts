import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { joinCall } from '@/lib/support/calls'
import { errorJson, requireMember } from '@/lib/support/http'

/** Gives the member or their coach a short-lived pass into the call's private audio room. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    return NextResponse.json(await joinCall(id, auth))
  } catch (error) {
    return errorJson(error, 'support/calls/join')
  }
}
