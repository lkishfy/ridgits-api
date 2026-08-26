import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { isNextResponse, requireRidgitsAuthAndAppCheck } from '@/lib/ridgits-auth'
import { markRidgitPassProfileVisited, markRidgitPassSeen } from '@/lib/ridgits/pass-handlers'

export async function POST(request: NextRequest) {
  const auth = await requireRidgitsAuthAndAppCheck(request)
  if (isNextResponse(auth)) return auth

  let body: { passId?: string; profileVisited?: boolean } = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!body.passId?.trim()) {
    return NextResponse.json({ error: 'passId is required' }, { status: 400 })
  }

  try {
    const result = body.profileVisited
      ? await markRidgitPassProfileVisited(auth.uid, body.passId.trim())
      : await markRidgitPassSeen(auth.uid, body.passId.trim())
    return NextResponse.json(result)
  } catch (error) {
    const { message, status } = apiErrorResponse(error)
    return NextResponse.json({ error: message }, { status })
  }
}
