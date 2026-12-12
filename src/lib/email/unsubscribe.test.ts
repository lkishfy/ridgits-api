import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isValidUnsubscribeToken, unsubscribeToken, unsubscribeUrl } from '@/lib/email/unsubscribe'

describe('unsubscribe links', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.RIDGITS_EMAIL_SECRET = 'test-secret'
  })
  afterEach(() => {
    process.env = { ...saved }
  })

  it('accepts the token it issued for that member', () => {
    expect(isValidUnsubscribeToken('uid-1', unsubscribeToken('uid-1'))).toBe(true)
  })

  it('refuses another member’s token, a changed token, and an empty one', () => {
    const token = unsubscribeToken('uid-1')
    expect(isValidUnsubscribeToken('uid-2', token)).toBe(false)
    expect(isValidUnsubscribeToken('uid-1', `${token.slice(0, -1)}A`)).toBe(false)
    expect(isValidUnsubscribeToken('uid-1', '')).toBe(false)
    expect(isValidUnsubscribeToken('', token)).toBe(false)
  })

  it('issues different tokens under a different secret', () => {
    const first = unsubscribeToken('uid-1')
    process.env.RIDGITS_EMAIL_SECRET = 'another-secret'
    expect(unsubscribeToken('uid-1')).not.toBe(first)
  })

  it('builds a link to the unsubscribe endpoint carrying both parts', () => {
    const url = new URL(unsubscribeUrl('uid-1'))
    expect(url.pathname).toBe('/api/email/unsubscribe')
    expect(url.searchParams.get('u')).toBe('uid-1')
    expect(isValidUnsubscribeToken('uid-1', url.searchParams.get('t') ?? '')).toBe(true)
  })
})
