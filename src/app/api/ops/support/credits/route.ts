import { NextRequest, NextResponse } from 'next/server'
import { ApiError } from '@/lib/api-errors'
import { getAuthInstance } from '@/lib/firebase-admin'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { addSupportCallCredits } from '@/lib/support/credits'
import { errorJson, readJson, requireOps } from '@/lib/support/http'
import { opsGrantCreditBodySchema } from '@/lib/support/schemas'

/** Gives a member free call credits (a comped or make-good call). */
export async function POST(request: NextRequest) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsGrantCreditBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    let uid: string
    try {
      uid = (await getAuthInstance().getUserByEmail(body.email)).uid
    } catch {
      throw new ApiError('No Ridgits account uses that email.', 404, 'SUPPORT_MEMBER_NOT_FOUND')
    }
    const balance = await addSupportCallCredits(uid, body.amount)
    console.log('[ops/support/credits]', auth.email, 'granted', body.amount, 'to', uid)
    return NextResponse.json({ email: body.email, balance })
  } catch (error) {
    return errorJson(error, 'ops/support/credits')
  }
}
