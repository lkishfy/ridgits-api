import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase-admin', () => ({ getDb: () => ({}), getStorageInstance: () => ({}) }))
vi.mock('@/lib/support/coaches', () => ({ listCoaches: async () => [] }))

import { isPdf, isPng, isSigned, type SupportDocument, type SupportDocumentSignature } from '@/lib/support/documents'

const document = { id: 'd1', version: '1.0', requiresSignature: true } as SupportDocument
const signature = { documentId: 'd1', documentVersion: '1.0', coachId: 'tanya' } as SupportDocumentSignature

describe('consultant documents', () => {
  it('accepts only real PDFs', () => {
    expect(isPdf(Buffer.from('%PDF-1.7\n...'))).toBe(true)
    expect(isPdf(Buffer.from('<html>not a pdf</html>'))).toBe(false)
    expect(isPdf(Buffer.alloc(0))).toBe(false)
  })

  it('accepts only a PNG as a drawn signature', () => {
    expect(isPng(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]))).toBe(true)
    expect(isPng(Buffer.from('%PDF-1.7'))).toBe(false)
    expect(isPng(Buffer.alloc(0))).toBe(false)
  })

  it('treats a signature as valid only for the current version', () => {
    expect(isSigned(document, signature)).toBe(true)
    expect(isSigned(document, undefined)).toBe(false)
    expect(isSigned({ ...document, version: '1.1' }, signature)).toBe(false)
  })
})
