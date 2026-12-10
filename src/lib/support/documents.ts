import { randomUUID } from 'crypto'
import { ApiError } from '@/lib/api-errors'
import { getDb, getStorageInstance } from '@/lib/firebase-admin'
import { listCoaches, type SupportCoach } from '@/lib/support/coaches'
import { supportBucketName } from '@/lib/support/storage'

/**
 * Documents for consultants: a small repository each consultant sees as an inbox in the app.
 * A document can require a signature; a consultant with an unsigned required document
 * cannot take calls until they have read and signed it.
 */

const DOCUMENTS = 'supportDocuments'
const SIGNATURES = 'supportDocumentSignatures'
const FOLDER = 'support-documents'
const MAX_PDF_BYTES = 3 * 1024 * 1024
const MAX_SIGNATURE_BYTES = 400 * 1024
const SIGNATURE_FOLDER = 'support-signatures'
const LINK_MINUTES = 30

export interface SupportDocument {
  id: string
  title: string
  summary: string
  version: string
  requiresSignature: boolean
  /** The statement the consultant agrees to when signing, in the first person. */
  acknowledgement: string
  storagePath: string
  publishedAtMs: number
  active: boolean
}

export interface SupportDocumentSignature {
  documentId: string
  documentVersion: string
  coachId: string
  coachFirstName: string
  uid: string
  email: string
  signedName: string
  signedAtMs: number
  /** Where the drawn signature image is stored. Null for records made before signatures were drawn. */
  signaturePath: string | null
}

function toDocument(id: string, data: Record<string, unknown>): SupportDocument {
  return {
    id,
    title: String(data.title ?? ''),
    summary: String(data.summary ?? ''),
    version: String(data.version ?? ''),
    requiresSignature: data.requiresSignature === true,
    acknowledgement: String(data.acknowledgement ?? ''),
    storagePath: String(data.storagePath ?? ''),
    publishedAtMs: Number(data.publishedAtMs ?? 0),
    active: data.active !== false,
  }
}

function signatureId(documentId: string, coachId: string): string {
  return `${documentId}__${coachId}`
}

export async function listDocuments(): Promise<SupportDocument[]> {
  const snapshot = await getDb().collection(DOCUMENTS).get()
  return snapshot.docs
    .map((doc) => toDocument(doc.id, doc.data()))
    .filter((document) => document.active)
    .sort((a, b) => b.publishedAtMs - a.publishedAtMs)
}

export async function getDocument(id: string): Promise<SupportDocument> {
  const snapshot = await getDb().collection(DOCUMENTS).doc(id).get()
  const document = snapshot.exists ? toDocument(id, snapshot.data() ?? {}) : null
  if (!document || !document.active) throw new ApiError('That document was not found.', 404, 'SUPPORT_DOCUMENT_NOT_FOUND')
  return document
}

export function isPdf(bytes: Buffer): boolean {
  return bytes.length > 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-'
}

export async function createDocument(input: {
  title: string
  summary: string
  version: string
  requiresSignature: boolean
  acknowledgement: string
  pdfBase64: string
}): Promise<SupportDocument> {
  const bytes = Buffer.from(input.pdfBase64.replace(/^data:application\/pdf;base64,/, ''), 'base64')
  if (!isPdf(bytes)) throw new ApiError('Upload a PDF file.', 400, 'SUPPORT_DOCUMENT_INVALID')
  if (bytes.length > MAX_PDF_BYTES) throw new ApiError('That PDF is too large. Keep it under 3 MB.', 413, 'SUPPORT_DOCUMENT_TOO_LARGE')
  if (input.requiresSignature && !input.acknowledgement.trim()) {
    throw new ApiError('Add the statement consultants agree to when they sign.', 400, 'SUPPORT_DOCUMENT_INVALID')
  }

  const id = randomUUID()
  const storagePath = `${FOLDER}/${id}.pdf`
  await getStorageInstance().bucket(supportBucketName()).file(storagePath).save(bytes, { resumable: false, contentType: 'application/pdf' })
  const document: Omit<SupportDocument, 'id'> = {
    title: input.title,
    summary: input.summary,
    version: input.version,
    requiresSignature: input.requiresSignature,
    acknowledgement: input.acknowledgement.trim(),
    storagePath,
    publishedAtMs: Date.now(),
    active: true,
  }
  await getDb().collection(DOCUMENTS).doc(id).set(document)
  return { id, ...document }
}

/** Hides a document from consultants. Signatures already given are kept as a record. */
export async function archiveDocument(id: string): Promise<void> {
  await getDocument(id)
  await getDb().collection(DOCUMENTS).doc(id).set({ active: false, archivedAtMs: Date.now() }, { merge: true })
}

async function linkTo(path: string): Promise<string> {
  const [url] = await getStorageInstance()
    .bucket(supportBucketName())
    .file(path)
    .getSignedUrl({ action: 'read', expires: Date.now() + LINK_MINUTES * 60 * 1000 })
  return url
}

function fileLink(document: SupportDocument): Promise<string> {
  return linkTo(document.storagePath)
}

export function isPng(bytes: Buffer): boolean {
  return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
}

function decodeSignature(base64: string): Buffer {
  const bytes = Buffer.from(base64.replace(/^data:image\/png;base64,/, ''), 'base64')
  if (!isPng(bytes)) throw new ApiError('Draw your signature to sign.', 400, 'SUPPORT_SIGNATURE_INVALID')
  if (bytes.length > MAX_SIGNATURE_BYTES) throw new ApiError('That signature image is too large.', 413, 'SUPPORT_SIGNATURE_INVALID')
  return bytes
}

export async function listSignatures(): Promise<SupportDocumentSignature[]> {
  const snapshot = await getDb().collection(SIGNATURES).get()
  return snapshot.docs.map((doc) => doc.data() as SupportDocumentSignature)
}

async function signaturesForCoach(coachId: string): Promise<Map<string, SupportDocumentSignature>> {
  const snapshot = await getDb().collection(SIGNATURES).where('coachId', '==', coachId).get()
  return new Map(snapshot.docs.map((doc) => [String(doc.get('documentId')), doc.data() as SupportDocumentSignature]))
}

/** A document counts as signed only when the signature is for the document's current version. */
export function isSigned(document: SupportDocument, signature: SupportDocumentSignature | undefined): boolean {
  return Boolean(signature && signature.documentVersion === document.version)
}

/** The consultant's inbox: every active document, a short-lived link to read it, and whether they signed. */
export async function documentsForCoach(coach: SupportCoach) {
  const [documents, signatures] = await Promise.all([listDocuments(), signaturesForCoach(coach.id)])
  return Promise.all(
    documents.map(async (document) => {
      const signature = signatures.get(document.id)
      const signed = isSigned(document, signature)
      return {
        id: document.id,
        title: document.title,
        summary: document.summary,
        version: document.version,
        requiresSignature: document.requiresSignature,
        acknowledgement: document.acknowledgement,
        publishedAt: new Date(document.publishedAtMs).toISOString(),
        fileUrl: await fileLink(document),
        signedName: signed ? signature!.signedName : null,
        signedAt: signed ? new Date(signature!.signedAtMs).toISOString() : null,
        signatureUrl: signed && signature!.signaturePath ? await linkTo(signature!.signaturePath) : null,
      }
    }),
  )
}

/** Titles of required documents this consultant has not signed yet. */
export async function unsignedRequiredDocuments(coachId: string): Promise<string[]> {
  const [documents, signatures] = await Promise.all([listDocuments(), signaturesForCoach(coachId)])
  return documents
    .filter((document) => document.requiresSignature && !isSigned(document, signatures.get(document.id)))
    .map((document) => document.title)
}

export async function signDocument(
  documentId: string,
  coach: SupportCoach,
  user: { uid: string; email: string | null },
  signedName: string,
  signatureImageBase64: string,
): Promise<SupportDocumentSignature> {
  const document = await getDocument(documentId)
  if (!document.requiresSignature) {
    throw new ApiError('This document does not need a signature.', 409, 'SUPPORT_DOCUMENT_NO_SIGNATURE')
  }
  const name = signedName.trim().replace(/\s+/g, ' ')
  if (name.length < 3 || !name.includes(' ')) {
    throw new ApiError('Type your full name to sign.', 400, 'SUPPORT_SIGNATURE_INVALID')
  }
  const image = decodeSignature(signatureImageBase64)
  const signaturePath = `${SIGNATURE_FOLDER}/${signatureId(document.id, coach.id)}-${Date.now()}.png`
  await getStorageInstance().bucket(supportBucketName()).file(signaturePath).save(image, { resumable: false, contentType: 'image/png' })

  const signature: SupportDocumentSignature = {
    documentId: document.id,
    documentVersion: document.version,
    coachId: coach.id,
    coachFirstName: coach.firstName,
    uid: user.uid,
    email: user.email ?? '',
    signedName: name,
    signedAtMs: Date.now(),
    signaturePath,
  }
  await getDb()
    .collection(SIGNATURES)
    .doc(signatureId(document.id, coach.id))
    .set({ ...signature, documentTitle: document.title, acknowledgement: document.acknowledgement })
  return signature
}

/** For the ops dashboard: each document with who has and has not signed it. */
export async function documentsWithSignatures() {
  const [documents, signatures, coaches] = await Promise.all([listDocuments(), listSignatures(), listCoaches()])
  return Promise.all(
    documents.map(async (document) => ({
      id: document.id,
      title: document.title,
      version: document.version,
      requiresSignature: document.requiresSignature,
      publishedAtMs: document.publishedAtMs,
      coaches: await Promise.all(
        coaches.map(async (coach) => {
          const signature = signatures.find((item) => item.documentId === document.id && item.coachId === coach.id)
          const signed = isSigned(document, signature)
          return {
            coachId: coach.id,
            firstName: coach.firstName,
            signedName: signed ? signature!.signedName : null,
            signedAtMs: signed ? signature!.signedAtMs : null,
            signatureUrl: signed && signature!.signaturePath ? await linkTo(signature!.signaturePath) : null,
          }
        }),
      ),
    })),
  )
}
