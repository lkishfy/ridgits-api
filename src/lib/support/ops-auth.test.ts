import { NextRequest, NextResponse } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const verifyIdToken = vi.fn()
vi.mock('@/lib/firebase-admin', () => ({ verifyIdToken: (token: string) => verifyIdToken(token) }))
vi.mock('@/lib/ridgits-app-check', () => ({ isAppCheckRequired: () => false, verifyAppCheckToken: vi.fn() }))

import { requireOps } from '@/lib/support/http'

function request(token?: string) {
  return new NextRequest('https://example.test/api/ops/support', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

afterEach(() => {
  delete process.env.RIDGITS_OPS_EMAILS
  verifyIdToken.mockReset()
})

describe('ops dashboard access', () => {
  it('refuses requests with no sign-in', async () => {
    process.env.RIDGITS_OPS_EMAILS = 'owner@example.com'
    const result = await requireOps(request())
    expect(result).toBeInstanceOf(NextResponse)
    expect((result as NextResponse).status).toBe(401)
  })

  it('refuses a signed-in member who is not on the allowlist', async () => {
    process.env.RIDGITS_OPS_EMAILS = 'owner@example.com'
    verifyIdToken.mockResolvedValue({ uid: 'u1', email: 'member@example.com', email_verified: true })
    const result = await requireOps(request('token'))
    expect((result as NextResponse).status).toBe(403)
  })

  it('refuses an allowlisted email that is not verified', async () => {
    process.env.RIDGITS_OPS_EMAILS = 'owner@example.com'
    verifyIdToken.mockResolvedValue({ uid: 'u1', email: 'owner@example.com', email_verified: false })
    const result = await requireOps(request('token'))
    expect((result as NextResponse).status).toBe(403)
  })

  it('refuses everyone when no allowlist is configured', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'u1', email: 'owner@example.com', email_verified: true })
    const result = await requireOps(request('token'))
    expect((result as NextResponse).status).toBe(403)
  })

  it('lets a verified allowlisted email in', async () => {
    process.env.RIDGITS_OPS_EMAILS = 'owner@example.com'
    verifyIdToken.mockResolvedValue({ uid: 'u1', email: 'Owner@Example.com', email_verified: true })
    const result = await requireOps(request('token'))
    expect(result).toEqual({ uid: 'u1', email: 'Owner@Example.com', emailVerified: true })
  })
})
