import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { archiveDocument } from '@/lib/support/documents'
import { errorJson, requireOps } from '@/lib/support/http'

/** Removes a document from consultants' inboxes. Past signatures are kept. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  try {
    await archiveDocument(id)
    return NextResponse.json({ archived: true })
  } catch (error) {
    return errorJson(error, 'ops/support/documents/id')
  }
}
