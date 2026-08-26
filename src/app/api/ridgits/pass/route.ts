import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { isNextResponse, requireRidgitsAuthAndAppCheck } from '@/lib/ridgits-auth'
import { recordRidgitPass } from '@/lib/ridgits/pass-handlers'

export async function POST(request: NextRequest) {
  const auth = await requireRidgitsAuthAndAppCheck(request)
  if (isNextResponse(auth)) return auth

  let body: { ridgitId?: string; answers?: number[] } = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const ridgitId = body.ridgitId?.trim()
  if (!ridgitId) {
    return NextResponse.json({ error: 'ridgitId is required' }, { status: 400 })
  }

  const answers = body.answers
  if (!Array.isArray(answers) || answers.length === 0) {
    return NextResponse.json({ error: 'answers is required' }, { status: 400 })
  }

  try {
    const result = await recordRidgitPass(auth.uid, ridgitId, answers)
    return NextResponse.json(result)
  } catch (error) {
    const { message, status } = apiErrorResponse(error)
    return NextResponse.json({ error: message }, { status })
  }
}
