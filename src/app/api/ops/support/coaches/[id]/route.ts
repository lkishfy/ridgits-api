import { NextRequest, NextResponse } from 'next/server'
import { isNextResponse } from '@/lib/ridgits-auth'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { getCoach, updateCoachProfile } from '@/lib/support/coaches'
import { errorJson, readJson, requireOps } from '@/lib/support/http'
import { opsCoachUpdateBodySchema } from '@/lib/support/schemas'

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireOps(request)
  if (isNextResponse(auth)) return auth
  const { id } = await context.params
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(opsCoachUpdateBodySchema, raw)
  if (body instanceof NextResponse) return body

  try {
    await getCoach(id)
    return NextResponse.json({ coach: await updateCoachProfile(id, body) })
  } catch (error) {
    return errorJson(error, 'ops/support/coaches/id')
  }
}
