import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase-admin', () => ({ getDb: () => ({}), getStorageInstance: () => ({}) }))
const coaches = [
  { id: 'tanya', coachEmail: 'tanya@example.com' },
  { id: 'jillian', coachEmail: null },
]
vi.mock('@/lib/support/coaches', () => ({ listCoaches: async () => coaches }))

import { coachForUser, decodeImage, imageKind } from '@/lib/support/coach-photo'

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)])
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)])

describe('coach photo', () => {
  it('recognises JPEG and PNG by their bytes and nothing else', () => {
    expect(imageKind(jpeg)).toBe('jpeg')
    expect(imageKind(png)).toBe('png')
    expect(imageKind(Buffer.from('<svg onload=alert(1)>'))).toBeNull()
    expect(imageKind(Buffer.from('GIF89a..........'))).toBeNull()
  })

  it('accepts a data URL or plain base64, and rejects junk, empty and oversized uploads', () => {
    expect(decodeImage(jpeg.toString('base64')).kind).toBe('jpeg')
    expect(decodeImage(`data:image/png;base64,${png.toString('base64')}`).kind).toBe('png')
    expect(() => decodeImage(Buffer.from('not an image at all').toString('base64'))).toThrow(/JPEG or PNG/)
    expect(() => decodeImage('')).toThrow()
    const huge = Buffer.concat([jpeg, Buffer.alloc(3 * 1024 * 1024)])
    expect(() => decodeImage(huge.toString('base64'))).toThrow(/too large/)
  })

  it('only treats a verified, matching sign-in email as that coach', async () => {
    expect((await coachForUser({ email: 'Tanya@Example.com', emailVerified: true }))?.id).toBe('tanya')
    expect(await coachForUser({ email: 'tanya@example.com', emailVerified: false })).toBeNull()
    expect(await coachForUser({ email: 'someone@example.com', emailVerified: true })).toBeNull()
    expect(await coachForUser({ email: null, emailVerified: true })).toBeNull()
  })
})
