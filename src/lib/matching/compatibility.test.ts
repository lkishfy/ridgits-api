import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { calculateCompatibility } from '@/lib/matching/compatibility'
import { normalizeQuizProgress, type NormalizedQuizProgress } from '@/lib/matching/quiz-normalize'
import { QUIZ_QUESTION_IDS } from '@/lib/matching/quiz-question-ids'

type StoredQuiz = {
  answers?: Record<string, unknown>
  preferredAnswers?: Record<string, unknown>
  importance?: Record<string, number>
  dealbreakers?: Record<string, boolean>
}

type Fixture = { name: string; user1: StoredQuiz; user2: StoredQuiz; expected: Record<string, number> }

const fixtures = JSON.parse(
  readFileSync(path.join(__dirname, 'quiz-compatibility-fixtures.json'), 'utf8'),
) as { cases: Fixture[] }

function user(stored: StoredQuiz): NormalizedQuizProgress {
  return normalizeQuizProgress(stored as Record<string, unknown>)
}

/** One question per category, both people giving the same answer: 100 everywhere. */
const AGREEING: Record<string, number> = {
  comm_000: 1,
  intim_000: 1,
  vals_000: 1,
  socl_000: 1,
  comt_000: 1,
}

describe('calculateCompatibility: answers and ideal answers', () => {
  it('scores 100 when both people give the same answers and set no ideal answer', () => {
    const result = calculateCompatibility(user({ answers: AGREEING }), user({ answers: AGREEING }))
    expect(result).toEqual({
      communication: 100,
      intimacy: 100,
      values: 100,
      social: 100,
      commitment: 100,
      overall: 100,
    })
  })

  it('uses a person’s own answer as their ideal answer when none is stored', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: 0 } }),
      user({ answers: { ...AGREEING, comm_000: 2 } }),
    )
    expect(result.communication).toBe(0)
    expect(result.overall).toBe(80)
  })

  it('treats an empty stored ideal answer the same as none', () => {
    const result = calculateCompatibility(
      user({ answers: AGREEING, preferredAnswers: { comm_000: [] } }),
      user({ answers: AGREEING }),
    )
    expect(result.communication).toBe(100)
  })

  it('lets an ideal answer differ from the person’s own answer', () => {
    // Each wants the answer the other gave, though their own answers differ.
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: 0 }, preferredAnswers: { comm_000: [2] } }),
      user({ answers: { ...AGREEING, comm_000: 2 }, preferredAnswers: { comm_000: [0] } }),
    )
    expect(result.communication).toBe(100)
    expect(result.overall).toBe(100)
  })

  it('needs both people satisfied: one-sided satisfaction scores 0 for the category', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: 0 }, preferredAnswers: { comm_000: [0, 2] } }),
      user({ answers: { ...AGREEING, comm_000: 2 }, preferredAnswers: { comm_000: [2] } }),
    )
    expect(result.communication).toBe(0)
  })

  it('accepts any one of several ideal answers', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: 0 }, preferredAnswers: { comm_000: [1, 2, 3] } }),
      user({ answers: { ...AGREEING, comm_000: 3 }, preferredAnswers: { comm_000: [0] } }),
    )
    expect(result.communication).toBe(100)
  })

  it('matches a multi-select answer when any selected option is an ideal answer', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: [0, 1] }, preferredAnswers: { comm_000: [3] } }),
      user({ answers: { ...AGREEING, comm_000: [2, 3] }, preferredAnswers: { comm_000: [1] } }),
    )
    expect(result.communication).toBe(100)
  })

  it('does not match multi-select answers with no option in common with the ideal answer', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: [0, 1] } }),
      user({ answers: { ...AGREEING, comm_000: [2, 3] } }),
    )
    expect(result.communication).toBe(0)
  })

  it('treats a one-item array and a plain number as the same answer', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_000: [2] } }),
      user({ answers: { ...AGREEING, comm_000: 2 } }),
    )
    expect(result.communication).toBe(100)
  })

  it('weights questions by each person’s importance', () => {
    // Two communication questions: they agree on comm_000 and disagree on comm_001.
    const answers1 = { comm_000: 1, comm_001: 0 }
    const answers2 = { comm_000: 1, comm_001: 3 }
    const even = calculateCompatibility(user({ answers: answers1 }), user({ answers: answers2 }))
    expect(even.communication).toBe(50)

    const weighted = calculateCompatibility(
      user({ answers: answers1, importance: { comm_000: 250, comm_001: 50 } }),
      user({ answers: answers2, importance: { comm_000: 250, comm_001: 50 } }),
    )
    expect(weighted.communication).toBe(83)
  })

  it('ignores demographic questions and questions only one person answered', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, demo_000: [0], comm_001: 0 } }),
      user({ answers: { ...AGREEING, demo_000: [1], comm_002: 3 } }),
    )
    expect(result.overall).toBe(100)
  })

  it('gives every stored quiz question ID a scoring category', () => {
    for (const id of QUIZ_QUESTION_IDS) {
      if (id.startsWith('demo_')) continue
      const result = calculateCompatibility(user({ answers: { [id]: 1 } }), user({ answers: { [id]: 1 } }))
      const scored = [result.communication, result.intimacy, result.values, result.social, result.commitment]
      expect(scored.filter((score) => score === 100), id).toHaveLength(1)
    }
  })
})

describe('calculateCompatibility: categories with nothing to score', () => {
  it('leaves a category with no shared questions out of the overall score', () => {
    // They agree on everything they share, and share nothing in commitment.
    const { comt_000: _skipped, ...withoutCommitment } = AGREEING
    const result = calculateCompatibility(user({ answers: AGREEING }), user({ answers: withoutCommitment }))
    expect(result.commitment).toBe(0)
    expect(result.overall).toBe(100)
  })

  it('averages only the categories that were scored', () => {
    // Agree on communication, disagree on values, share nothing else: (100 + 0) / 2.
    const result = calculateCompatibility(
      user({ answers: { comm_000: 1, vals_000: 0 } }),
      user({ answers: { comm_000: 1, vals_000: 3 } }),
    )
    expect(result.overall).toBe(50)
  })

  it('counts a person who marked every shared question irrelevant as satisfied', () => {
    // User 1 does not care about communication at all; user 2 does and is satisfied.
    const result = calculateCompatibility(
      user({ answers: { comm_000: 1 }, preferredAnswers: { comm_000: [3] }, importance: { comm_000: 0 } }),
      user({ answers: { comm_000: 1 } }),
    )
    expect(result.communication).toBe(100)
    expect(result.overall).toBe(100)
  })

  it('leaves out a category both people marked entirely irrelevant', () => {
    const result = calculateCompatibility(
      user({ answers: { comm_000: 0, vals_000: 1 }, importance: { comm_000: 0 } }),
      user({ answers: { comm_000: 3, vals_000: 1 }, importance: { comm_000: 0 } }),
    )
    expect(result.communication).toBe(0)
    expect(result.overall).toBe(100)
  })

  it('scores 0 overall when the two people share no scorable question', () => {
    const result = calculateCompatibility(user({ answers: { comm_000: 1 } }), user({ answers: { vals_000: 1 } }))
    expect(result.overall).toBe(0)
  })
})

describe('calculateCompatibility: dealbreakers', () => {
  it('takes 5 points off the overall score for a dealbreaker the other person’s answer misses', () => {
    const base = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_001: 0 } }),
      user({ answers: { ...AGREEING, comm_001: 3 } }),
    )
    const withDealbreaker = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_001: 0 }, dealbreakers: { comm_001: true } }),
      user({ answers: { ...AGREEING, comm_001: 3 } }),
    )
    expect(base.overall).toBe(90)
    expect(withDealbreaker.overall).toBe(85)
    expect(withDealbreaker.communication).toBe(base.communication)
  })

  it('does not penalise a dealbreaker the other person’s answer satisfies', () => {
    const result = calculateCompatibility(
      user({ answers: AGREEING, dealbreakers: { comm_000: true, vals_000: true } }),
      user({ answers: AGREEING, dealbreakers: { socl_000: true } }),
    )
    expect(result.overall).toBe(100)
  })

  it('judges a dealbreaker against the ideal answer, not the person’s own answer', () => {
    // User 1 answered 0 but would accept 2 or 3. User 2 answered 3: no violation.
    const satisfied = calculateCompatibility(
      user({
        answers: { ...AGREEING, comm_001: 0 },
        preferredAnswers: { comm_001: [2, 3] },
        dealbreakers: { comm_001: true },
      }),
      user({ answers: { ...AGREEING, comm_001: 3 }, preferredAnswers: { comm_001: [0] } }),
    )
    expect(satisfied.overall).toBe(100)

    // User 2 answered 1, outside the ideal set: violation, even though user 2 is satisfied.
    const violated = calculateCompatibility(
      user({
        answers: { ...AGREEING, comm_001: 0 },
        preferredAnswers: { comm_001: [2, 3] },
        dealbreakers: { comm_001: true },
      }),
      user({ answers: { ...AGREEING, comm_001: 1 }, preferredAnswers: { comm_001: [0] } }),
    )
    // Communication: user 1 gets 50 of 100, user 2 gets 100 of 100 -> sqrt(50 * 100) = 71.
    expect(violated.communication).toBe(71)
    expect(violated.overall).toBe(Math.round((71 + 400) / 5) - 5)
  })

  it('counts violations from both people', () => {
    const result = calculateCompatibility(
      user({ answers: { ...AGREEING, comm_001: 0 }, dealbreakers: { comm_001: true } }),
      user({ answers: { ...AGREEING, comm_001: 3 }, dealbreakers: { comm_001: true } }),
    )
    expect(result.overall).toBe(80)
  })

  it('caps the dealbreaker penalty at 20 points', () => {
    const ids = ['comm_001', 'comm_002', 'comm_003', 'comm_004', 'comm_005', 'comm_006']
    const answers1 = { ...AGREEING, ...Object.fromEntries(ids.map((id) => [id, 0])) }
    const answers2 = { ...AGREEING, ...Object.fromEntries(ids.map((id) => [id, 3])) }
    const dealbreakers = Object.fromEntries(ids.map((id) => [id, true]))
    const without = calculateCompatibility(user({ answers: answers1 }), user({ answers: answers2 }))
    const withAll = calculateCompatibility(user({ answers: answers1, dealbreakers }), user({ answers: answers2 }))
    expect(without.overall - withAll.overall).toBe(20)
  })

  it('never goes below 0', () => {
    const answers1 = { comm_001: 0, comm_002: 0 }
    const answers2 = { comm_001: 3, comm_002: 3 }
    const result = calculateCompatibility(
      user({ answers: answers1, dealbreakers: { comm_001: true, comm_002: true } }),
      user({ answers: answers2 }),
    )
    expect(result.overall).toBe(0)
  })

  it('ignores a dealbreaker stored as false, and one on a question the other person skipped', () => {
    const result = calculateCompatibility(
      user({
        answers: { ...AGREEING, comm_001: 0, comm_002: 0 },
        dealbreakers: { comm_001: false, comm_002: true },
      }),
      user({ answers: { ...AGREEING, comm_001: 3 } }),
    )
    expect(result.overall).toBe(90)
  })

  it('ignores a dealbreaker on a question its owner has not answered', () => {
    const result = calculateCompatibility(
      user({ answers: AGREEING, dealbreakers: { comm_001: true } }),
      user({ answers: { ...AGREEING, comm_001: 3 } }),
    )
    expect(result.overall).toBe(100)
  })
})

describe('normalizeQuizProgress: what the apps store', () => {
  it('reads the iOS document: four maps keyed by question ID', () => {
    const normalized = normalizeQuizProgress({
      answers: { comm_000: 2, comm_001: [0, 3], demo_000: [1] },
      preferredAnswers: { comm_000: [1, 2], comm_001: [0, 3] },
      importance: { comm_000: 1000, comm_001: 50 },
      dealbreakers: { comm_000: true },
    })
    expect(normalized.answers).toEqual({ comm_000: 2, comm_001: [0, 3], demo_000: [1] })
    expect(normalized.preferredAnswers).toEqual({ comm_000: [1, 2], comm_001: [0, 3] })
    expect(normalized.importance).toEqual({ comm_000: 1000, comm_001: 50 })
    expect(normalized.dealbreakers).toEqual({ comm_000: true })
  })

  it('reads the nested per-question record too', () => {
    const normalized = normalizeQuizProgress({
      answers: {
        comm_000: { answer: 2, preferredAnswers: [1, 2], importance: 250, dealbreaker: true },
        comm_001: { answers: [0, 3], preferredAnswers: [0, 3], importance: 50, dealbreaker: false },
      },
    })
    expect(normalized.answers).toEqual({ comm_000: 2, comm_001: [0, 3] })
    expect(normalized.preferredAnswers).toEqual({ comm_000: [1, 2], comm_001: [0, 3] })
    expect(normalized.importance).toEqual({ comm_000: 250, comm_001: 50 })
    expect(normalized.dealbreakers).toEqual({ comm_000: true })
  })

  it('moves legacy numbered keys to question IDs in all four maps together', () => {
    // Index 3 is comm_000 and index 23 is intim_000 in the original question order.
    expect(QUIZ_QUESTION_IDS[3]).toBe('comm_000')
    expect(QUIZ_QUESTION_IDS[23]).toBe('intim_000')
    const normalized = normalizeQuizProgress({
      answers: { '3': 2, legacy_23: [0, 1] },
      preferredAnswers: { '3': [1], legacy_23: [0, 1] },
      importance: { '3': 1000, legacy_23: 10 },
      dealbreakers: { '3': true },
    })
    expect(normalized.answers).toEqual({ comm_000: 2, intim_000: [0, 1] })
    expect(normalized.preferredAnswers).toEqual({ comm_000: [1], intim_000: [0, 1] })
    expect(normalized.importance).toEqual({ comm_000: 1000, intim_000: 10 })
    expect(normalized.dealbreakers).toEqual({ comm_000: true })
  })

  it('prefers the ID key when a legacy key for the same question is also stored', () => {
    const normalized = normalizeQuizProgress({
      answers: { '3': 0, comm_000: 2 },
      preferredAnswers: { '3': [0], comm_000: [2, 3] },
      importance: { '3': 1, comm_000: 250 },
      dealbreakers: { '3': true, comm_000: false },
    })
    expect(normalized.answers).toEqual({ comm_000: 2 })
    expect(normalized.preferredAnswers).toEqual({ comm_000: [2, 3] })
    expect(normalized.importance).toEqual({ comm_000: 250 })
    expect(normalized.dealbreakers).toEqual({ comm_000: false })
  })

  it('keeps a numbered key past the end of the original list out of every question', () => {
    const normalized = normalizeQuizProgress({ answers: { [String(QUIZ_QUESTION_IDS.length)]: 1 } })
    expect(normalized.answers).toEqual({ [`legacy_${QUIZ_QUESTION_IDS.length}`]: 1 })
  })

  it('scores a migrated legacy document the same as its ID-keyed equivalent', () => {
    const other = user({ answers: { comm_000: 1, intim_000: 1 } })
    const legacy = user({
      answers: { '3': 2, '23': 1 },
      preferredAnswers: { '3': [0] },
      dealbreakers: { '3': true },
    })
    const modern = user({
      answers: { comm_000: 2, intim_000: 1 },
      preferredAnswers: { comm_000: [0] },
      dealbreakers: { comm_000: true },
    })
    expect(calculateCompatibility(legacy, other)).toEqual(calculateCompatibility(modern, other))
  })
})

describe('calculateCompatibility: shared fixtures with the iOS app', () => {
  // The iOS repo runs the same stored documents through its own scorer
  // (Tests/QuizLogicTests) and must get these numbers. If scoring changes here on purpose,
  // regenerate the file and copy it to the iOS repo.
  it.each(fixtures.cases.map((fixture) => [fixture.name, fixture] as const))('%s', (_name, fixture) => {
    expect(fixtures.cases.length).toBe(30)
    const result = calculateCompatibility(user(fixture.user1), user(fixture.user2))
    expect(result).toEqual(fixture.expected)
  })
})
