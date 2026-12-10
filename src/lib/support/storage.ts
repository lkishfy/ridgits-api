/** The Cloud Storage bucket used for Support files (recordings, coach photos, consultant documents). */
export function supportBucketName(): string {
  const explicit = process.env.FIREBASE_STORAGE_BUCKET?.trim() || process.env.SUPPORT_RECORDINGS_BUCKET?.trim()
  if (explicit) return explicit
  const project = process.env.FIREBASE_PROJECT_ID?.trim()
  if (!project) throw new Error('No storage bucket is configured')
  return `${project}.firebasestorage.app`
}
