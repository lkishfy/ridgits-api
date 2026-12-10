import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase-admin', () => ({ getDb: () => ({}), getStorageInstance: () => ({}) }))
vi.mock('@/lib/support/coaches', () => ({ listCoaches: async () => [] }))

import { isPdf, isSigned, type SupportDocument, type SupportDocumentSignature } from '@/lib/support/documents'

const document = { id: 'd1', version: '1.0', requiresSignature: true } as SupportDocument
const signature = { documentId: 'd1', documentVersion: '1.0', coachId: 'tanya' } as SupportDocumentSignature

describe('consultant documents', () => {
  it('accepts only real PDFs', () => {
    expect(isPdf(Buffer.from('%PDF-1.7\n...'))).toBe(true)
    expect(isPdf(Buffer.from('<html>not a pdf</html>'))).toBe(false)
    expect(isPdf(Buffer.alloc(0))).toBe(false)
  })

  it('treats a signature as valid only for the current version', () => {
    expect(isSigned(document, signature)).toBe(true)
    expect(isSigned(document, undefined)).toBe(false)
    expect(isSigned({ ...document, version: '1.1' }, signature)).toBe(false)
  })
})
