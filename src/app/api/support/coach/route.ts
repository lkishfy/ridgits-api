import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/schemas/parse-body'
import { updateCoachProfile } from '@/lib/support/coaches'
import { readJson } from '@/lib/support/http'
import { isNextResponse } from '@/lib/ridgits-auth'
import { coachPastBooking, listBookingsForCoach, listPastBookingsForCoach } from '@/lib/support/bookings'
import { coachForUser } from '@/lib/support/coach-photo'
import { unsignedRequiredDocuments } from '@/lib/support/documents'
import { errorJson, requireMember } from '@/lib/support/http'

/**
 * Consultant view. A coach signs in to the normal app with the email set on their coach
 * record and gets their upcoming calls; everyone else gets `isCoach: false`.
 */
export async function GET(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  try {
    const coach = await coachForUser(auth)
    if (!coach) return NextResponse.json({ isCoach: false, calls: [] })
    const [calls, past, unsigned] = await Promise.all([
      listBookingsForCoach(coach.id),
      listPastBookingsForCoach(coach.id),
      unsignedRequiredDocuments(coach.id),
    ])
    return NextResponse.json({
      isCoach: true,
      coachId: coach.id,
      firstName: coach.firstName,
      bio: coach.bio,
      photoUrl: coach.photoUrl,
      unsignedDocuments: unsigned.length,
      shownToMembers: coach.active,
      calendly: {
        connected: coach.calendly.connected,
        accountEmail: coach.calendly.accountEmail,
        eventTypeName: coach.calendly.eventTypeName,
      },
      avatarBackgroundHex: coach.avatarBackgroundHex,
      avatarForegroundHex: coach.avatarForegroundHex,
      calls: calls.map((call) => ({
        id: call.id,
        memberName: call.userName,
        startTime: call.startTime,
        endTime: call.endTime,
        status: call.status,
      })),
      pastCalls: past.map(coachPastBooking),
    })
  } catch (error) {
    return errorJson(error, 'support/coach')
  }
}

const profileSchema = z
  .object({
    bio: z.string().trim().max(600).optional(),
    /** Whether members can see and book this consultant. */
    takingBookings: z.boolean().optional(),
  })
  .refine((value) => value.bio !== undefined || value.takingBookings !== undefined, 'Nothing to change.')

/** A consultant edits their own bio and switches their own bookings on or off. Their name and order stay with ops. */
export async function PATCH(request: NextRequest) {
  const auth = await requireMember(request)
  if (isNextResponse(auth)) return auth
  const raw = await readJson(request)
  if (raw instanceof NextResponse) return raw
  const body = parseJsonBody(profileSchema, raw)
  if (body instanceof NextResponse) return body
  try {
    const coach = await coachForUser(auth)
    if (!coach) {
      return NextResponse.json({ error: 'Only consultants can edit a consultant bio.', code: 'SUPPORT_NOT_A_COACH' }, { status: 403 })
    }
    const updated = await updateCoachProfile(coach.id, {
      ...(body.bio !== undefined ? { bio: body.bio } : {}),
      ...(body.takingBookings !== undefined ? { active: body.takingBookings } : {}),
    })
    return NextResponse.json({ bio: updated.bio, shownToMembers: updated.active })
  } catch (error) {
    return errorJson(error, 'support/coach')
  }
}
