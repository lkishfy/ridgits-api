import { NextRequest, NextResponse } from 'next/server'
import { apiErrorResponse } from '@/lib/api-errors'
import { isNextResponse, requireRidgitsAuthAndAppCheck } from '@/lib/ridgits-auth'
import { getDb } from '@/lib/firebase-admin'
import { publicProfileFieldsFromUser } from '@/lib/profile-public-sync'

export async function POST(request: NextRequest) {
  const auth = await requireRidgitsAuthAndAppCheck(request)
  if (isNextResponse(auth)) return auth

  try {
    const userSnap = await getDb().collection('users').doc(auth.uid).get()
    if (!userSnap.exists) {
      return NextResponse.json({ error: 'User profile not found' }, { status: 404 })
    }

    const publicFields = publicProfileFieldsFromUser(userSnap.data() ?? {})
    await getDb().collection('publicProfiles').doc(auth.uid).set(publicFields, { merge: true })

    return NextResponse.json({ ok: true })
  } catch (error) {
    const { message, status, code } = apiErrorResponse(error)
    return NextResponse.json({ error: message, code }, { status })
  }
}
