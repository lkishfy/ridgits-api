import { randomUUID } from 'crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getDb, getStorageInstance } from '@/lib/firebase-admin'
import { listCoaches, type SupportCoach } from '@/lib/support/coaches'

/**
 * A coach's own photo for their Support card. It is separate from their dating-profile photo,
 * so changing it never touches profile verification.
 */

const MAX_BYTES = 3 * 1024 * 1024
const FOLDER = 'support-coaches'

function bucketName(): string {
  const explicit = process.env.FIREBASE_STORAGE_BUCKET?.trim() || process.env.SUPPORT_RECORDINGS_BUCKET?.trim()
  if (explicit) return explicit
  const project = process.env.FIREBASE_PROJECT_ID?.trim()
  if (!project) throw new Error('No storage bucket is configured')
  return `${project}.firebasestorage.app`
}

/** The coach record that belongs to this signed-in person, by their verified sign-in email. */
export async function coachForUser(user: { email: string | null; emailVerified: boolean }): Promise<SupportCoach | null> {
  const email = user.emailVerified ? user.email?.toLowerCase() : null
  if (!email) return null
  return (await listCoaches()).find((coach) => coach.coachEmail === email) ?? null
}

/** JPEG or PNG only, judged by the file's first bytes rather than by what the client says it is. */
export function imageKind(bytes: Buffer): 'jpeg' | 'png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  return null
}

export function decodeImage(base64: string): { bytes: Buffer; kind: 'jpeg' | 'png' } {
  const bytes = Buffer.from(base64.replace(/^data:image\/\w+;base64,/, ''), 'base64')
  if (bytes.length === 0) throw new ApiError('Choose a photo to upload.', 400, 'SUPPORT_PHOTO_INVALID')
  if (bytes.length > MAX_BYTES) throw new ApiError('That photo is too large. Choose a smaller one.', 413, 'SUPPORT_PHOTO_TOO_LARGE')
  const kind = imageKind(bytes)
  if (!kind) throw new ApiError('Use a JPEG or PNG photo.', 400, 'SUPPORT_PHOTO_INVALID')
  return { bytes, kind }
}

function pathFromUrl(url: string | null): string | null {
  const match = url?.match(/\/o\/([^?]+)\?/)
  const path = match ? decodeURIComponent(match[1]!) : null
  return path?.startsWith(`${FOLDER}/`) ? path : null
}

async function deleteStored(url: string | null): Promise<void> {
  const path = pathFromUrl(url)
  if (!path) return
  try {
    await getStorageInstance().bucket(bucketName()).file(path).delete()
  } catch (error) {
    console.error('[support/coach-photo] could not delete the old photo', error)
  }
}

export async function setCoachPhoto(coach: SupportCoach, base64: string): Promise<string> {
  const { bytes, kind } = decodeImage(base64)
  const bucket = bucketName()
  const path = `${FOLDER}/${coach.id}/${randomUUID()}.${kind === 'jpeg' ? 'jpg' : 'png'}`
  // The download token makes this one file readable by its link, the way Firebase download URLs work.
  const token = randomUUID()
  await getStorageInstance()
    .bucket(bucket)
    .file(path)
    .save(bytes, {
      resumable: false,
      contentType: kind === 'jpeg' ? 'image/jpeg' : 'image/png',
      metadata: { cacheControl: 'public, max-age=86400', metadata: { firebaseStorageDownloadTokens: token } },
    })
  const photoUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${token}`
  await getDb().collection('supportCoaches').doc(coach.id).set({ photoUrl, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  await deleteStored(coach.photoUrl)
  return photoUrl
}

export async function removeCoachPhoto(coach: SupportCoach): Promise<void> {
  await getDb().collection('supportCoaches').doc(coach.id).set({ photoUrl: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  await deleteStored(coach.photoUrl)
}
