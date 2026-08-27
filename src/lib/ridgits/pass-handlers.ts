import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { sendEngagementPush } from '@/lib/push-notifications'
import { getDb } from '@/lib/firebase-admin'
import {
  isRidgitPairUnlocked,
  recordMutualRidgitUnlockIfNeeded,
} from '@/lib/ridgits/pair-unlock'

async function getDisplayName(uid: string): Promise<string> {
  const snap = await getDb().collection('publicProfiles').doc(uid).get()
  const name = String(snap.data()?.name ?? '').trim()
  return name || 'Someone on Ridgits'
}

function answersPass(questions: Array<{ correctAnswer?: number }>, answers: number[]): boolean {
  if (questions.length === 0 || answers.length !== questions.length) return false
  return questions.every((q, index) => answers[index] === q.correctAnswer)
}

export async function recordRidgitPass(
  passerId: string,
  ridgitId: string,
  answers: number[],
) {
  const db = getDb()
  const ridgitSnap = await db.collection('ridgits').doc(ridgitId).get()
  if (!ridgitSnap.exists) throw new ApiError('Ridgit not found.', 404)

  const ridgit = ridgitSnap.data() ?? {}
  const ownerId = String(ridgit.userId ?? '')
  if (!ownerId) throw new ApiError('Ridgit not found.', 404)
  if (ownerId === passerId) throw new ApiError('You cannot pass your own ridgit.', 400)

  const questions = (ridgit.questions as Array<{ correctAnswer?: number }>) ?? []
  if (!answersPass(questions, answers)) {
    throw new ApiError('Answers did not pass this ridgit.', 400, 'RIDGIT_NOT_PASSED')
  }

  const existing = await db
    .collection('ridgitPasses')
    .where('ridgitId', '==', ridgitId)
    .where('passerUserId', '==', passerId)
    .limit(1)
    .get()

  if (!existing.empty) {
    const mutualUnlock = await isRidgitPairUnlocked(passerId, ownerId)
    return {
      passId: existing.docs[0]!.id,
      alreadyRecorded: true,
      mutualUnlock,
      otherUserId: ownerId,
    }
  }

  const passerName = await getDisplayName(passerId)
  const ridgitTitle = String(ridgit.title ?? 'Ridgit quiz').trim() || 'Ridgit quiz'

  const ref = await db.collection('ridgitPasses').add({
    ridgitId,
    ridgitOwnerId: ownerId,
    passerUserId: passerId,
    passerName,
    ridgitTitle,
    createdAt: FieldValue.serverTimestamp(),
    seen: false,
    profileVisited: false,
  })

  await sendEngagementPush({
    userId: ownerId,
    category: 'ridgits',
    type: 'ridgit_passed',
    title: `${passerName} passed your quiz`,
    body: 'View their profile and take their Ridgit quiz to unlock social handles.',
    collapseKey: `ridgit-pass-${passerId}`,
    data: {
      route: 'inbox',
      passId: ref.id,
      passerUserId: passerId,
      ridgitId,
    },
  })

  const newlyUnlocked = await recordMutualRidgitUnlockIfNeeded(passerId, ownerId)
  const mutualUnlock = newlyUnlocked || await isRidgitPairUnlocked(passerId, ownerId)

  if (newlyUnlocked) {
    const ownerName = await getDisplayName(ownerId)
    await sendEngagementPush({
      userId: passerId,
      category: 'ridgits',
      type: 'ridgit_mutual_unlock',
      title: 'Social unlocked!',
      body: `You and ${ownerName} both passed — tap to see each other's handles.`,
      collapseKey: `ridgit-unlock-${ownerId}`,
      data: {
        route: 'social_unlock',
        otherUserId: ownerId,
      },
    })
    await sendEngagementPush({
      userId: ownerId,
      category: 'ridgits',
      type: 'ridgit_mutual_unlock',
      title: 'Social unlocked!',
      body: `${passerName} passed your quiz too — tap to see each other's handles.`,
      collapseKey: `ridgit-unlock-${passerId}`,
      data: {
        route: 'social_unlock',
        otherUserId: passerId,
      },
    })
  }

  return {
    passId: ref.id,
    alreadyRecorded: false,
    mutualUnlock,
    otherUserId: ownerId,
  }
}

export async function markRidgitPassSeen(ownerId: string, passId: string) {
  const db = getDb()
  const ref = db.collection('ridgitPasses').doc(passId)
  const snap = await ref.get()
  if (!snap.exists) throw new ApiError('Pass not found.', 404)
  const data = snap.data() ?? {}
  if (data.ridgitOwnerId !== ownerId) throw new ApiError('Not allowed.', 403)

  await ref.set({ seen: true, seenAt: FieldValue.serverTimestamp() }, { merge: true })
  return { passId, seen: true }
}

export async function markRidgitPassProfileVisited(ownerId: string, passId: string) {
  const db = getDb()
  const ref = db.collection('ridgitPasses').doc(passId)
  const snap = await ref.get()
  if (!snap.exists) throw new ApiError('Pass not found.', 404)
  const data = snap.data() ?? {}
  if (data.ridgitOwnerId !== ownerId) throw new ApiError('Not allowed.', 403)

  await ref.set(
    {
      seen: true,
      profileVisited: true,
      profileVisitedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
  return { passId, profileVisited: true }
}

export async function dismissRidgitPass(ownerId: string, passId: string) {
  const db = getDb()
  const ref = db.collection('ridgitPasses').doc(passId)
  const snap = await ref.get()
  if (!snap.exists) throw new ApiError('Pass not found.', 404)
  const data = snap.data() ?? {}
  if (data.ridgitOwnerId !== ownerId) throw new ApiError('Not allowed.', 403)
  await ref.delete()
  return { passId, removed: true }
}
