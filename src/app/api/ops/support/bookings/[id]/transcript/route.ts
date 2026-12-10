import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { getTranscript, retryTranscript } from '@/lib/support/calls'
import { errorJson, requireOps } from '@/lib/support/http'

export const maxDuration = 300

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    return NextResponse.json({ transcript: await getTranscript(id) })
  } catch (error) {
    return errorJson(error, 'ops/support/transcript')
  }
}

/** Runs the transcript again from the saved recording. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    await retryTranscript(id)
    return NextResponse.json({ transcript: await getTranscript(id) })
  } catch (error) {
    return errorJson(error, 'ops/support/transcript')
  }
}
