import { FieldValue } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getDb } from '@/lib/firebase-admin'

/** Call credits live on the user document, next to poke credits. One credit is one 30-minute call. */
const FIELD = 'supportCallCreditBalance'

function readBalance(data: Record<string, unknown> | undefined): number {
  return typeof data?.[FIELD] === 'number' ? Math.max(0, data[FIELD] as number) : 0
}

export async function getSupportCallCredits(uid: string): Promise<number> {
  const snapshot = await getDb().collection('users').doc(uid).get()
  return readBalance(snapshot.data())
}

export async function addSupportCallCredits(uid: string, amount: number): Promise<number> {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Invalid call credit amount')
  const ref = getDb().collection('users').doc(uid)
  await ref.set({ [FIELD]: FieldValue.increment(amount) }, { merge: true })
  return readBalance((await ref.get()).data())
}

/** Atomically spends one credit, or throws 402 when the member has none. */
export async function spendSupportCallCredit(uid: string): Promise<number> {
  const db = getDb()
  const ref = db.collection('users').doc(uid)
  return db.runTransaction(async (tx) => {
    const balance = readBalance((await tx.get(ref)).data())
    if (balance < 1) {
      throw new ApiError('Buy a call to book this time.', 402, 'SUPPORT_CALL_CREDIT_REQUIRED')
    }
    tx.set(ref, { [FIELD]: balance - 1 }, { merge: true })
    return balance - 1
  })
}

export interface SupportRefund {
  transactionId: string
  uid: string
  atMs: number
  /** False when the credit had already been spent on a call, so ops should decide what to do. */
  creditRemoved: boolean
}

/**
 * Apple refunded a call purchase. If the credit is still unused it is removed; if it was
 * already spent, the refund is only recorded so it appears on the ops dashboard.
 */
export async function recordSupportCallRefund(uid: string, transactionId: string): Promise<void> {
  const db = getDb()
  const userRef = db.collection('users').doc(uid)
  const refundRef = db.collection('supportRefunds').doc(transactionId)
  await db.runTransaction(async (tx) => {
    const [userSnap, refundSnap] = await Promise.all([tx.get(userRef), tx.get(refundRef)])
    if (refundSnap.exists) return
    const balance = readBalance(userSnap.data())
    if (balance >= 1) tx.set(userRef, { [FIELD]: balance - 1 }, { merge: true })
    tx.set(refundRef, { uid, atMs: Date.now(), creditRemoved: balance >= 1 })
  })
}

export async function listSupportRefunds(limit = 50): Promise<SupportRefund[]> {
  const snapshot = await getDb().collection('supportRefunds').orderBy('atMs', 'desc').limit(limit).get()
  return snapshot.docs.map((doc) => ({
    transactionId: doc.id,
    uid: String(doc.get('uid') ?? ''),
    atMs: Number(doc.get('atMs') ?? 0),
    creditRemoved: doc.get('creditRemoved') === true,
  }))
}
