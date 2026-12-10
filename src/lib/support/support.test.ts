import { createHmac } from 'crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { openSlots } from '@/lib/support/bookings'
import { verifyCalendlySignature } from '@/lib/support/calendly'
import { isOpsEmail } from '@/lib/support/config'
import { decryptSecret, encryptSecret } from '@/lib/support/secrets'
import { opsBookingActionBodySchema, supportBookingBodySchema } from '@/lib/support/schemas'

const saved = { ...process.env }
afterEach(() => {
  process.env = { ...saved }
})

describe('ops allowlist', () => {
  it('lets nobody in when the allowlist is empty', () => {
    delete process.env.RIDGITS_OPS_EMAILS
    expect(isOpsEmail('owner@example.com')).toBe(false)
    expect(isOpsEmail(null)).toBe(false)
  })

  it('matches only listed emails, ignoring case and spaces', () => {
    process.env.RIDGITS_OPS_EMAILS = ' Owner@Example.com , second@example.com'
    expect(isOpsEmail('owner@example.com')).toBe(true)
    expect(isOpsEmail('SECOND@example.com ')).toBe(true)
    expect(isOpsEmail('owner@example.com.evil.test')).toBe(false)
    expect(isOpsEmail('other@example.com')).toBe(false)
  })
})

describe('coach token encryption', () => {
  it('round-trips and does not store the token in the clear', () => {
    process.env.SUPPORT_SECRETS_KEY = 'a-long-test-key-for-support'
    const stored = encryptSecret('calendly-token-value')
    expect(stored).not.toContain('calendly-token-value')
    expect(decryptSecret(stored)).toBe('calendly-token-value')
    expect(encryptSecret('calendly-token-value')).not.toBe(stored)
  })

  it('cannot be read with a different key, and refuses to run without one', () => {
    process.env.SUPPORT_SECRETS_KEY = 'a-long-test-key-for-support'
    const stored = encryptSecret('calendly-token-value')
    process.env.SUPPORT_SECRETS_KEY = 'another-long-test-key-value'
    expect(() => decryptSecret(stored)).toThrow()
    delete process.env.SUPPORT_SECRETS_KEY
    expect(() => encryptSecret('x')).toThrow(/SUPPORT_SECRETS_KEY/)
  })
})

describe('Calendly webhook signature', () => {
  const key = 'signing-key'
  const body = '{"event":"invitee.canceled"}'
  const now = 1_800_000_000_000
  const sign = (timestamp: number, payload = body, secret = key) =>
    `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')}`

  it('accepts a fresh, correctly signed body', () => {
    expect(verifyCalendlySignature(sign(now / 1000), body, key, now)).toBe(true)
  })

  it('rejects a wrong key, a changed body, an old timestamp and a missing header', () => {
    expect(verifyCalendlySignature(sign(now / 1000, body, 'other'), body, key, now)).toBe(false)
    expect(verifyCalendlySignature(sign(now / 1000), body + ' ', key, now)).toBe(false)
    expect(verifyCalendlySignature(sign(now / 1000 - 600), body, key, now)).toBe(false)
    expect(verifyCalendlySignature(null, body, key, now)).toBe(false)
    expect(verifyCalendlySignature('t=abc,v1=00', body, key, now)).toBe(false)
  })
})

describe('open slots', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  it('drops past, held and duplicate times and sorts the rest', () => {
    const held = new Set([Date.parse('2026-12-11T15:00:00Z')])
    expect(
      openSlots(
        ['2026-12-11T16:00:00Z', '2026-12-11T15:00:00Z', '2026-12-10T11:00:00Z', '2026-12-11T16:00:00.000Z', 'nonsense', '2026-12-11T14:30:00Z'],
        held,
        now,
      ),
    ).toEqual(['2026-12-11T14:30:00.000Z', '2026-12-11T16:00:00.000Z'])
  })
})

describe('request bodies', () => {
  it('requires a real time to book', () => {
    expect(supportBookingBodySchema.safeParse({ coachId: 'tanya', startTime: 'soon' }).success).toBe(false)
    expect(supportBookingBodySchema.safeParse({ coachId: 'tanya', startTime: '2026-12-11T16:00:00Z' }).success).toBe(true)
  })

  it('only accepts known ops actions', () => {
    expect(opsBookingActionBodySchema.safeParse({ action: 'refund' }).success).toBe(false)
    expect(opsBookingActionBodySchema.safeParse({ action: 'cancel', returnCredit: true }).success).toBe(true)
    expect(opsBookingActionBodySchema.safeParse({ action: 'mark', outcome: 'paid' }).success).toBe(false)
  })
})

describe('past call transcript state', () => {
  it('says ready, pending or unavailable', async () => {
    const { coachPastBooking } = await import('@/lib/support/bookings')
    const base = { id: 'b', coachId: 'tanya', userName: 'Sam', startTime: 's', endTime: 'e' } as never as Parameters<typeof coachPastBooking>[0]
    expect(coachPastBooking({ ...base, transcriptState: 'ready', recordingState: 'saved' }).transcript).toBe('ready')
    expect(coachPastBooking({ ...base, transcriptState: 'transcribing', recordingState: 'saved' }).transcript).toBe('pending')
    expect(coachPastBooking({ ...base, transcriptState: null, recordingState: 'recording' }).transcript).toBe('pending')
    expect(coachPastBooking({ ...base, transcriptState: 'failed', recordingState: 'failed' }).transcript).toBe('unavailable')
    expect(coachPastBooking({ ...base, transcriptState: null, recordingState: null }).transcript).toBe('unavailable')
  })

  it('is never part of what a member sees', async () => {
    const { publicPastBooking } = await import('@/lib/support/bookings')
    const booking = { id: 'b', coachId: 'tanya', coachFirstName: 'Tanya', startTime: 's', endTime: 'e', transcriptState: 'ready', recordingState: 'saved' } as never as Parameters<typeof publicPastBooking>[0]
    expect(publicPastBooking(booking)).not.toHaveProperty('transcript')
  })

  it('can be read only by the consultant who took the call', async () => {
    const { coachMayReadTranscript } = await import('@/lib/support/bookings')
    expect(coachMayReadTranscript({ coachId: 'tanya' }, 'tanya')).toBe(true)
    expect(coachMayReadTranscript({ coachId: 'tanya' }, 'jillian')).toBe(false)
    expect(coachMayReadTranscript({ coachId: 'tanya' }, null)).toBe(false)
  })
})

describe('which coaches members see', () => {
  it('needs both the ops switch and a connected calendar', async () => {
    const { isBookableCoach } = await import('@/lib/support/bookings')
    const calendly = (connected: boolean) => ({ connected }) as never
    expect(isBookableCoach({ active: true, calendly: calendly(true) })).toBe(true)
    expect(isBookableCoach({ active: true, calendly: calendly(false) })).toBe(false)
    expect(isBookableCoach({ active: false, calendly: calendly(true) })).toBe(false)
  })
})

describe('Calendly token permissions', () => {
  it('reads the missing permissions wherever Calendly puts them', async () => {
    const { requiredScopesFrom } = await import('@/lib/support/calendly')
    expect(requiredScopesFrom({ required_scopes: ['users:read'] })).toEqual(['users:read'])
    expect(requiredScopesFrom({ details: { required_scopes: ['event_types:read', 'users:read'] } })).toEqual(['event_types:read', 'users:read'])
    expect(requiredScopesFrom({ details: [{ required_scopes: ['webhooks:write'] }] })).toEqual(['webhooks:write'])
    expect(requiredScopesFrom({ message: 'nope' })).toEqual([])
  })

  it('tells the consultant to make a token with every permission', async () => {
    const { CalendlyError } = await import('@/lib/support/calendly')
    const { explainCalendlyError } = await import('@/lib/support/calendly-connect')
    const explained = explainCalendlyError(new CalendlyError("This operation requires the scopes listed in the 'required_scopes' array.", 403, 'Permission Denied', ['users:read'])) as Error
    expect(explained.message).toMatch(/missing permissions \(it needs users:read\)/)
    expect(explained.message).toMatch(/every permission ticked/)
    const noList = explainCalendlyError(new CalendlyError("This operation requires the scopes listed in the 'required_scopes' array.", 403)) as Error
    expect(noList.message).toMatch(/missing permissions\./)
    expect((explainCalendlyError(new CalendlyError('bad', 401)) as Error).message).toMatch(/did not accept/)
  })
})

describe('Ridgits Ultimate', () => {
  it('is the Ultra tier with an ultimate plan and one included call a month', async () => {
    const products = await import('@/lib/ridgits-products')
    expect(products.SUBSCRIPTION_PRODUCT_IDS.Ultimate).toEqual({ tier: 'ultra', billing: 'monthly', plan: 'ultimate' })
    expect(products.SUPPORTED_IAP_PRODUCT_IDS.has('Ultimate')).toBe(true)
    expect(products.subscriptionPlanForProduct('Ultimate')).toBe('ultimate')
    expect(products.includedSupportCallsForProduct('Ultimate')).toBe(1)
  })

  it('gives other plans no plan marker and no included calls', async () => {
    const products = await import('@/lib/ridgits-products')
    for (const id of ['Ultra', 'Premium', 'Plus', 'RidgitsSupportCall30', 'nonsense']) {
      expect(products.subscriptionPlanForProduct(id)).toBeNull()
      expect(products.includedSupportCallsForProduct(id)).toBe(0)
    }
  })

  it('shows the plan only while the subscription is active', async () => {
    const { effectiveSubscriptionPlan, effectiveSubscriptionTier } = await import('@/lib/subscription-badge')
    const active = { subscriptionProductId: 'Ultimate', subscriptionTier: 'ultra', isSubscribed: true, subscriptionStatus: 'active' }
    expect(effectiveSubscriptionPlan(active)).toBe('ultimate')
    expect(effectiveSubscriptionTier(active)).toBe('ultra')
    expect(effectiveSubscriptionPlan({ ...active, subscriptionStatus: 'canceled' })).toBeNull()
    expect(effectiveSubscriptionPlan({ ...active, subscriptionProductId: 'Ultra' })).toBeNull()
    expect(effectiveSubscriptionPlan(null)).toBeNull()
  })
})
