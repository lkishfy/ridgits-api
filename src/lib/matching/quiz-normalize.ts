import { FieldValue, type QueryDocumentSnapshot } from 'firebase-admin/firestore'
import { getDb } from '@/lib/firebase-admin'
import { questionIdForIndex } from '@/lib/matching/quiz-question-ids'

export interface NormalizedQuizProgress {
  answers: Record<string, unknown>
  preferredAnswers: Record<string, unknown>
  importance: Record<string, number>
  dealbreakers: Record<string, boolean>
  completed?: boolean
  archetype?: unknown
}

function isIdBasedKey(key: string): boolean {
  return /^[a-z]/i.test(key)
}

function migrateQuestionKey(key: string): string {
  if (key.startsWith('legacy_')) {
    const index = parseInt(key.slice('legacy_'.length), 10)
    if (!Number.isNaN(index)) return questionIdForIndex(index)
  }
  if (isIdBasedKey(key)) return key
  const index = parseInt(key, 10)
  if (Number.isNaN(index)) return key
  return questionIdForIndex(index)
}

function migrateStringKeyedMap<T>(map: Record<string, T>): Record<string, T> {
  const migrated: Record<string, T> = {}
  const entries = Object.entries(map).sort(([a], [b]) => {
    const aIsId = isIdBasedKey(a)
    const bIsId = isIdBasedKey(b)
    if (aIsId !== bIsId) return aIsId ? 1 : -1
    return a.localeCompare(b)
  })
  for (const [key, value] of entries) {
    migrated[migrateQuestionKey(key)] = value
  }
  return migrated
}

function isDemographicQuestionKey(key: string): boolean {
  if (key.startsWith('demo_')) return true
  const num = parseInt(key, 10)
  return !Number.isNaN(num) && num < 3
}

/** Personality answers required to unlock matching (mirrors iOS `minimumAnswersToComplete`). */
export const QUIZ_COMPLETION_ANSWER_THRESHOLD = 53

export function personalityAnswerCount(answers: Record<string, unknown>): number {
  return Object.keys(answers).filter((key) => {
    if (isDemographicQuestionKey(key)) return false
    const value = answers[key]
    if (value === undefined || value === null) return false
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === 'string') return value.trim() !== ''
    return true
  }).length
}

export function hasEnoughPersonalityAnswers(answers: Record<string, unknown>): boolean {
  return personalityAnswerCount(answers) >= QUIZ_COMPLETION_ANSWER_THRESHOLD
}

function readStoredQuestionsAnswered(raw: Record<string, unknown>): number {
  const value = raw.questionsAnswered
  if (typeof value === 'number' && !Number.isNaN(value)) return value
  if (typeof value === 'string') {
    const parsed = parseInt(value, 10)
    return Number.isNaN(parsed) ? 0 : parsed
  }
  return 0
}

function userProfileMarksQuizComplete(userProfile?: Record<string, unknown>): boolean {
  if (!userProfile) return false
  return userProfile.onboardingCompleted === true || userProfile.quizCompletedAt != null
}

/** Mirrors iOS `isQuizCompleted` / `ensureQuizCompletionRecorded` eligibility. */
export function isQuizCompleteForMatching(
  raw: Record<string, unknown>,
  _userProfile?: Record<string, unknown>,
): boolean {
  const normalized = normalizeQuizProgress(raw)
  return hasEnoughPersonalityAnswers(normalized.answers)
}

const ELIGIBLE_QUIZ_DOCS_TTL_MS = 30_000
let eligibleQuizDocsCache: { docs: QueryDocumentSnapshot[]; fetchedAt: number } | null = null
let eligibleQuizDocsInFlight: Promise<QueryDocumentSnapshot[]> | null = null

async function fetchMatchingEligibleQuizDocs(): Promise<QueryDocumentSnapshot[]> {
  const db = getDb()
  const [eligibleSnap, completedSnap] = await Promise.all([
    db.collection('quizProgress').where('eligibleForMatching', '==', true).get(),
    db.collection('quizProgress').where('completed', '==', true).get(),
  ])

  const byId = new Map<string, QueryDocumentSnapshot>()
  for (const doc of eligibleSnap.docs) byId.set(doc.id, doc)
  for (const doc of completedSnap.docs) byId.set(doc.id, doc)
  return [...byId.values()].filter((doc) =>
    isQuizCompleteForMatching(doc.data() ?? {}),
  )
}

/**
 * Quiz progress docs that may appear in matching candidate pools.
 *
 * This reads every completed quiz, and the app asks for nearby, nationwide and the close-match
 * count back to back, so the result is kept for 30 seconds on a warm instance and requests that
 * arrive together share one read. The viewer's own quiz is always read fresh by the callers.
 */
export async function getMatchingEligibleQuizDocs(): Promise<QueryDocumentSnapshot[]> {
  const cached = eligibleQuizDocsCache
  if (cached && Date.now() - cached.fetchedAt < ELIGIBLE_QUIZ_DOCS_TTL_MS) {
    return cached.docs
  }
  if (eligibleQuizDocsInFlight) return eligibleQuizDocsInFlight

  const request = fetchMatchingEligibleQuizDocs()
    .then((docs) => {
      eligibleQuizDocsCache = { docs, fetchedAt: Date.now() }
      return docs
    })
    .finally(() => {
      eligibleQuizDocsInFlight = null
    })
  eligibleQuizDocsInFlight = request
  return request
}

/** Supports web flat maps and iOS nested `answers[id].{answer,preferredAnswers,...}`. */
export function normalizeQuizProgress(raw: Record<string, unknown>): NormalizedQuizProgress {
  const answers: Record<string, unknown> = {}
  const preferredAnswers: Record<string, unknown> = {}
  const importance: Record<string, number> = {}
  const dealbreakers: Record<string, boolean> = {}

  const rawAnswers = raw.answers
  if (rawAnswers && typeof rawAnswers === 'object' && !Array.isArray(rawAnswers)) {
    for (const [key, value] of Object.entries(rawAnswers as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>
        if ('answer' in record || 'answers' in record) {
          if (record.answer !== undefined) answers[key] = record.answer
          else if (Array.isArray(record.answers)) answers[key] = record.answers
          if (record.preferredAnswers !== undefined) {
            preferredAnswers[key] = record.preferredAnswers
          }
          if (typeof record.importance === 'number') importance[key] = record.importance
          if (record.dealbreaker === true) dealbreakers[key] = true
          continue
        }
      }
      answers[key] = value
    }
  }

  if (raw.preferredAnswers && typeof raw.preferredAnswers === 'object') {
    Object.assign(preferredAnswers, raw.preferredAnswers as Record<string, unknown>)
  }
  if (raw.importance && typeof raw.importance === 'object') {
    Object.assign(importance, raw.importance as Record<string, number>)
  }
  if (raw.questionRatings && typeof raw.questionRatings === 'object') {
    const ratings = migrateStringKeyedMap(raw.questionRatings as Record<string, number>)
    for (const [key, value] of Object.entries(ratings)) {
      if (importance[key] === undefined && typeof value === 'number') {
        importance[key] = value
      }
    }
  }
  if (raw.dealbreakers && typeof raw.dealbreakers === 'object') {
    Object.assign(dealbreakers, raw.dealbreakers as Record<string, boolean>)
  }

  const migratedAnswers = migrateStringKeyedMap(answers)
  const migratedPreferred = migrateStringKeyedMap(preferredAnswers)
  const migratedImportance = migrateStringKeyedMap(importance)
  const migratedDealbreakers = migrateStringKeyedMap(dealbreakers)

  return {
    answers: migratedAnswers,
    preferredAnswers: migratedPreferred,
    importance: migratedImportance,
    dealbreakers: migratedDealbreakers,
    completed: raw.completed === true || hasEnoughPersonalityAnswers(migratedAnswers),
    archetype: raw.archetype,
  }
}

/** Persist migrated answer keys + completed flag when user has enough answers. */
export async function syncQuizProgressForMatching(
  uid: string,
  raw: Record<string, unknown>,
  userProfile?: Record<string, unknown>,
): Promise<NormalizedQuizProgress> {
  const normalized = normalizeQuizProgress(raw)
  const db = getDb()

  const storedAnswered = readStoredQuestionsAnswered(raw)
  const answerCount = personalityAnswerCount(normalized.answers)
  const shouldMarkComplete =
    raw.completed === true ||
    hasEnoughPersonalityAnswers(normalized.answers) ||
    storedAnswered >= QUIZ_COMPLETION_ANSWER_THRESHOLD
  const eligibleForMatching = shouldMarkComplete || userProfileMarksQuizComplete(userProfile)
  const keysNeedMigration = Object.keys((raw.answers as Record<string, unknown>) ?? {}).some(
    (key) => migrateQuestionKey(key) !== key,
  )
  const hasAnswerPayload = answerCount > 0

  const needsCompletionPatch = shouldMarkComplete && raw.completed !== true
  const needsEligibilityPatch = eligibleForMatching && raw.eligibleForMatching !== true
  const needsMigrationPatch = keysNeedMigration && hasAnswerPayload

  if (needsCompletionPatch || needsEligibilityPatch || needsMigrationPatch) {
    const payload: Record<string, unknown> = {
      eligibleForMatching: true,
      questionsAnswered: Math.max(answerCount, storedAnswered, QUIZ_COMPLETION_ANSWER_THRESHOLD),
    }

    if (shouldMarkComplete) {
      payload.completed = true
      payload.completedAt = FieldValue.serverTimestamp()
    }

    if (needsMigrationPatch) {
      payload.answers = normalized.answers
      payload.preferredAnswers = normalized.preferredAnswers
      payload.importance = normalized.importance
      payload.dealbreakers = normalized.dealbreakers
    }

    await db.collection('quizProgress').doc(uid).set(payload, { merge: true })
    await db.collection('topNationwideMatches').doc(uid).delete().catch(() => undefined)
  }

  return { ...normalized, completed: eligibleForMatching }
}
