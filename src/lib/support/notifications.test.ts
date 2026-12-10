import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase-admin', () => ({ getDb: () => ({}), getAuthInstance: () => ({}) }))
vi.mock('@/lib/push-notifications', () => ({ sendEngagementPush: vi.fn() }))
vi.mock('@/lib/support/coaches', () => ({ getCoach: vi.fn() }))

import { reminderDue, startTimeLabel, waitingMessage } from '@/lib/support/notifications'

const MIN = 60 * 1000

describe('call notifications', () => {
  it('tells the member when the coach is on, and the coach when the member is waiting', () => {
    const names = { coachFirstName: 'Tanya', userName: 'Sam' }
    expect(waitingMessage('coach', names).title).toBe('Tanya is ready for your call')
    expect(waitingMessage('member', names).title).toBe('Sam is waiting on your call')
  })

  it('reminds only for calls starting within about the next hour', () => {
    const now = 1_800_000_000_000
    expect(reminderDue(now + 30 * MIN, now)).toBe(true)
    expect(reminderDue(now + 65 * MIN, now)).toBe(true)
    expect(reminderDue(now + 90 * MIN, now)).toBe(false)
    expect(reminderDue(now - MIN, now)).toBe(false)
    expect(reminderDue(now, now)).toBe(false)
  })

  it("shows the start time in the member's timezone", () => {
    const start = Date.parse('2026-12-14T23:30:00Z')
    expect(startTimeLabel(start, 'America/New_York').replace(/ /g, ' ')).toBe('6:30 PM')
    expect(startTimeLabel(start, 'Not/AZone').replace(/ /g, ' ')).toBe('11:30 PM UTC')
  })
})
