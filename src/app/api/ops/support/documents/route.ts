import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { createDocument } from '@/lib/support/documents'
import { errorJson, readJson, requireOps } from '@/lib/support/http'

const bodySchema = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(300).optional(),
  version: z.string().trim().min(1).max(20),
  requiresSignature: z.boolean(),
  acknowledgement: z.string().trim().max(2000).optional(),
  pdfBase64: z.string().min(100).max(4_300_000),
})

/** Adds a PDF to every consultant's document inbox. */
export async function POST(request: NextRequest) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(bodySchema, raw)
  if (body instanceof NextResponse) return body
  try {
    const document = await createDocument({
      ...body,
      summary: body.summary ?? '',
      acknowledgement: body.acknowledgement ?? '',
    })
    console.log('[ops/support/documents]', auth.email, 'added', document.id)
    return NextResponse.json({ document })
  } catch (error) {
    return errorJson(error, 'ops/support/documents')
  }
}
