import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getDb } from '@/lib/firebase-admin'
import { conversationIdForUsers } from '@/lib/messaging/profanity'

export function pairUnlockIdForUsers(userA: string, userB: string): string {
  return conversationIdForUsers(userA, userB)
}

export async function isRidgitPairUnlocked(userA: string, userB: string): Promise<boolean> {
  if (userA === userB) return true
  const db = getDb()
  const snap = await db.collection('ridgitQuizUnlocks').doc(pairUnlockIdForUsers(userA, userB)).get()
  return snap.exists
}

async function hasRidgitPass(passerId: string, ownerId: string): Promise<boolean> {
  const db = getDb()
  const snap = await db
    .collection('ridgitPasses')
    .where('passerUserId', '==', passerId)
    .where('ridgitOwnerId', '==', ownerId)
    .limit(1)
    .get()
  return !snap.empty
}

export async function recordMutualRidgitUnlockIfNeeded(userA: string, userB: string): Promise<boolean> {
  if (userA === userB) return false

  const pairId = pairUnlockIdForUsers(userA, userB)
  const db = getDb()
  const ref = db.collection('ridgitQuizUnlocks').doc(pairId)
  const existing = await ref.get()
  if (existing.exists) return false

  const aPassedB = await hasRidgitPass(userA, userB)
  const bPassedA = await hasRidgitPass(userB, userA)
  if (!aPassedB || !bPassedA) return false

  await ref.set({
    userIds: [userA, userB].sort(),
    unlockedAt: FieldValue.serverTimestamp(),
  })
  return true
}

async function readUserSocial(uid: string) {
  const snap = await getDb().collection('users').doc(uid).get()
  const data = snap.data() ?? {}
  const socialHandle = String(data.socialHandle ?? '').trim()
  const socialPlatform = String(data.socialPlatform ?? '').trim().toLowerCase()
  const allowed = new Set(['instagram', 'tiktok'])
  return {
    socialHandle: socialHandle || null,
    socialPlatform: allowed.has(socialPlatform) ? socialPlatform : null,
  }
}

export async function getRidgitPairSocialUnlock(viewerUid: string, otherUserId: string) {
  if (viewerUid === otherUserId) {
    throw new ApiError('Invalid user.', 400)
  }

  const unlocked = await isRidgitPairUnlocked(viewerUid, otherUserId)
  if (!unlocked) {
    return { unlocked: false as const }
  }

  const [viewerSocial, otherSocial, otherProfileSnap] = await Promise.all([
    readUserSocial(viewerUid),
    readUserSocial(otherUserId),
    getDb().collection('publicProfiles').doc(otherUserId).get(),
  ])

  const otherName = String(otherProfileSnap.data()?.name ?? '').trim() || 'Someone on Ridgits'
  const otherImage = String(otherProfileSnap.data()?.image ?? '').trim()

  return {
    unlocked: true as const,
    otherUserId,
    otherUserName: otherName,
    otherUserImage: otherImage || null,
    otherSocialHandle: otherSocial.socialHandle,
    otherSocialPlatform: otherSocial.socialPlatform,
    viewerSocialHandle: viewerSocial.socialHandle,
    viewerSocialPlatform: viewerSocial.socialPlatform,
  }
}

export async function assertRidgitPairSocialAccess(viewerUid: string, targetUid: string): Promise<void> {
  if (viewerUid === targetUid) return
  if (await isRidgitPairUnlocked(viewerUid, targetUid)) return
  throw new ApiError(
    'Social info unlocks after you both pass each other\'s Ridgit quiz.',
    403,
    'SOCIAL_ACCESS_DENIED',
  )
}
