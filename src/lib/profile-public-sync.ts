import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'

const PUBLIC_PROFILE_FIELDS = [
  'name',
  'location',
  'locationCity',
  'locationStateCode',
  'age',
  'image',
  'about',
  'interests',
  'aspirations',
  'additionalImages',
] as const

function hasValidHttpsProfileImage(image: unknown): boolean {
  if (image == null) return true
  if (typeof image !== 'string') return false
  const trimmed = image.trim()
  if (!trimmed) return true
  return /^https:\/\/.+/.test(trimmed)
}

export function publicProfileFieldsFromUser(data: Record<string, unknown>): Record<string, unknown> {
  const image = data.image
  if (!hasValidHttpsProfileImage(image)) {
    throw new ApiError('Profile photo must be an https URL.', 400, 'INVALID_PROFILE_PHOTO')
  }

  const payload: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  }

  for (const key of PUBLIC_PROFILE_FIELDS) {
    if (key in data) {
      payload[key] = data[key]
    }
  }

  return payload
}
