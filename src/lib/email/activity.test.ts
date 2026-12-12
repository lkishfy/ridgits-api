import { describe, expect, it } from 'vitest'
import {
  EMAIL_MIN_GAP_MS,
  PENDING_MAX_AGE_MS,
  RECENTLY_ACTIVE_MS,
  decideActivityEmail,
  emailPostalAddress,
  tidyPending,
  unseenSince,
} from '@/lib/email/activity'
import { escapeHtml, nameList, renderActivityEmail } from '@/lib/email/activity-template'

const NOW = 1_800_000_000_000
const base = {
  now: NOW,
  pendingCount: 1,
  emailEnabled: true,
  email: 'member@example.com',
  emailVerified: true,
  allowAppleRelay: false,
  lastSentAt: null,
  lastActiveAt: null,
}

describe('decideActivityEmail', () => {
  it('sends when there is activity, a verified email, and the member is away', () => {
    expect(decideActivityEmail(base)).toEqual({ send: true })
  })

  it('never sends with no activity', () => {
    expect(decideActivityEmail({ ...base, pendingCount: 0 })).toEqual({ send: false, reason: 'nothing_pending' })
  })

  it('never sends to someone who unsubscribed', () => {
    expect(decideActivityEmail({ ...base, emailEnabled: false })).toEqual({ send: false, reason: 'unsubscribed' })
  })

  it('needs a verified email address', () => {
    expect(decideActivityEmail({ ...base, email: null }).send).toBe(false)
    expect(decideActivityEmail({ ...base, emailVerified: false }).send).toBe(false)
  })

  it('skips Apple relay addresses unless they are switched on', () => {
    const relay = { ...base, email: 'abc123@privaterelay.appleid.com' }
    expect(decideActivityEmail(relay)).toEqual({ send: false, reason: 'relay_email' })
    expect(decideActivityEmail({ ...relay, allowAppleRelay: true })).toEqual({ send: true })
  })

  it('sends at most one email in the gap', () => {
    expect(decideActivityEmail({ ...base, lastSentAt: NOW - EMAIL_MIN_GAP_MS + 1 })).toEqual({
      send: false,
      reason: 'too_soon',
    })
    expect(decideActivityEmail({ ...base, lastSentAt: NOW - EMAIL_MIN_GAP_MS })).toEqual({ send: true })
  })

  it('does not email someone who opened the app recently', () => {
    expect(decideActivityEmail({ ...base, lastActiveAt: NOW - RECENTLY_ACTIVE_MS + 1 })).toEqual({
      send: false,
      reason: 'recently_active',
    })
    expect(decideActivityEmail({ ...base, lastActiveAt: NOW - RECENTLY_ACTIVE_MS })).toEqual({ send: true })
  })
})

describe('footer address', () => {
  it('defaults to the Brooklyn address and can be overridden', () => {
    const saved = process.env.RIDGITS_EMAIL_POSTAL_ADDRESS
    delete process.env.RIDGITS_EMAIL_POSTAL_ADDRESS
    expect(emailPostalAddress()).toBe('Ridgits, 93 19th St, Brooklyn, NY')
    const email = renderActivityEmail({
      firstName: null,
      pokes: [{ name: 'Heidi', imageUrl: null }],
      quizAttempts: [],
      openUrl: 'https://ridgits.com',
      unsubscribeUrl: 'https://api.example/unsub',
      postalAddress: emailPostalAddress(),
    })
    expect(email.html).toContain('93 19th St, Brooklyn, NY')
    expect(email.text).toContain('93 19th St, Brooklyn, NY')
    process.env.RIDGITS_EMAIL_POSTAL_ADDRESS = 'Somewhere else'
    expect(emailPostalAddress()).toBe('Somewhere else')
    if (saved === undefined) delete process.env.RIDGITS_EMAIL_POSTAL_ADDRESS
    else process.env.RIDGITS_EMAIL_POSTAL_ADDRESS = saved
  })
})

describe('pending activity', () => {
  it('keeps one entry per person, newest first, and drops old ones', () => {
    const items = [
      { fromUserId: 'a', name: 'A', at: NOW - 10 },
      { fromUserId: 'b', name: 'B', at: NOW - 5 },
      { fromUserId: 'a', name: 'A', at: NOW - 1 },
      { fromUserId: 'c', name: 'C', at: NOW - PENDING_MAX_AGE_MS - 1 },
    ]
    expect(tidyPending(items, NOW).map((item) => `${item.fromUserId}:${NOW - item.at}`)).toEqual(['a:1', 'b:5'])
  })

  it('drops activity from before the member last opened the app', () => {
    const items = [
      { fromUserId: 'a', name: 'A', at: 100 },
      { fromUserId: 'b', name: 'B', at: 300 },
    ]
    expect(unseenSince(items, 200).map((item) => item.fromUserId)).toEqual(['b'])
    expect(unseenSince(items, null)).toHaveLength(2)
  })
})

describe('renderActivityEmail', () => {
  const links = { openUrl: 'https://ridgits.com', unsubscribeUrl: 'https://api.example/unsub?u=1&t=2' }

  it('names one poker in the subject and body', () => {
    const email = renderActivityEmail({
      firstName: 'Louis',
      pokes: [{ name: 'Heidi', imageUrl: 'https://img.example/h.jpg' }],
      quizAttempts: [],
      ...links,
    })
    expect(email.subject).toBe('Heidi poked you on Ridgits')
    expect(email.html).toContain("Louis, here's some activity you may have missed on Ridgits.")
    expect(email.html).toContain('1 poke')
    expect(email.html).toContain('https://img.example/h.jpg')
    expect(email.text).toContain('Heidi poked you.')
  })

  it('tells a member without a quiz that people tried to take it', () => {
    const email = renderActivityEmail({
      firstName: null,
      pokes: [],
      quizAttempts: [{ name: 'Sam', imageUrl: null }, { name: 'Ana', imageUrl: null }],
      ...links,
    })
    expect(email.subject).toBe('2 people tried to take your Ridgits quiz')
    expect(email.text).toContain("Sam and Ana tried to take your quiz, but you haven't made one yet.")
    expect(email.html).toContain("Here's some activity")
  })

  it('uses the pending-notifications subject when there is both', () => {
    const email = renderActivityEmail({
      firstName: 'Louis',
      pokes: [{ name: 'Heidi', imageUrl: null }],
      quizAttempts: [{ name: 'Sam', imageUrl: null }],
      ...links,
    })
    expect(email.subject).toBe('You have notifications pending on Ridgits')
    expect(email.html).toContain('1 poke  ·  1 quiz attempt')
  })

  it('always carries the app link, support address and unsubscribe link', () => {
    const email = renderActivityEmail({ firstName: null, pokes: [{ name: 'Heidi', imageUrl: null }], quizAttempts: [], ...links })
    for (const body of [email.html, email.text]) {
      expect(body).toContain('support@ridgits.com')
      expect(body).toContain('https://ridgits.com')
      expect(body).toContain('unsub?u=1')
    }
    expect(email.html).toContain('Go to Ridgits')
    expect(email.html).toContain('Unsubscribe')
  })

  it('escapes names and refuses image URLs that are not plain https', () => {
    const email = renderActivityEmail({
      firstName: '<b>Lou</b>',
      pokes: [{ name: '<script>x</script>', imageUrl: 'javascript:alert(1)' }],
      quizAttempts: [],
      ...links,
    })
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('<b>Lou</b>')
    expect(email.html).not.toContain('javascript:')
    expect(escapeHtml(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;')
  })

  it('lists names the way a person would', () => {
    const people = (names: string[]) => names.map((name) => ({ name, imageUrl: null }))
    expect(nameList(people(['Heidi']))).toBe('Heidi')
    expect(nameList(people(['Heidi', 'Sam']))).toBe('Heidi and Sam')
    expect(nameList(people(['Heidi', 'Sam', 'Ana']))).toBe('Heidi, Sam and 1 other')
    expect(nameList(people(['Heidi', 'Sam', 'Ana', 'Bo']))).toBe('Heidi, Sam and 2 others')
  })
})
