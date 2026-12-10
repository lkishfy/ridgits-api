import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { coachForUser } from '@/lib/support/coach-photo'
import { documentsForCoach, signDocument } from '@/lib/support/documents'
import { errorJson, readJson, requireMember } from '@/lib/support/http'

const bodySchema = z.object({
  signedName: z.string().trim().min(3).max(120),
  signatureImageBase64: z.string().min(100).max(600_000),
})

/**
 * A consultant signs a document with their typed full name and a drawn signature. The date is
 * the server's own time, and the account and the wording agreed to are recorded with it.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(bodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    const coach = await coachForUser(auth)
    if (!coach) {
      return NextResponse.json({ error: 'Only consultants can sign documents.', code: 'SUPPORT_NOT_A_COACH' }, { status: 403 })
    }
    await signDocument(id, coach, auth, body.signedName, body.signatureImageBase64)
    return NextResponse.json({ documents: await documentsForCoach(coach) })
  } catch (error) {
    return errorJson(error, 'support/coach/documents/sign')
  }
}
