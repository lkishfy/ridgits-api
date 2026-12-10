import { FieldValue, type Transaction } from 'firebase-admin/firestore'
import { ApiError } from '@/lib/api-errors'
import { getDb } from '@/lib/firebase-admin'

/**
 * Call credits: one credit is one 30-minute call.
 *
 * They live in their own collection, keyed by member, and never on the member's user document.
 * Members can write parts of their own user document from the app, so a balance kept there
 * could be edited by the member. No client rule exists for this collection, so only the
 * server can read or change it.
 */
const COLLECTION = 'supportCallCredits'
const REFUNDS = 'supportRefunds'

function ref(uid: string) {
  return getDb().collection(COLLECTION).doc(uid)
}

function readBalance(data: Record<string, unknown> | undefined): number {
  return typeof data?.balance === 'number' ? Math.max(0, data.balance) : 0
}

export async function getSupportCallCredits(uid: string): Promise<number> {
  return readBalance((await ref(uid).get()).data())
}

export async function addSupportCallCredits(uid: string, amount: number): Promise<number> {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Invalid call credit amount')
  await ref(uid).set({ balance: FieldValue.increment(amount), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  return getSupportCallCredits(uid)
}

/** Adds purchased credits as part of the purchase-linking transaction, so a purchase is credited exactly once. */
export function creditPurchaseInTransaction(tx: Transaction, uid: string, amount: number): void {
  tx.set(
    ref(uid),
    { balance: FieldValue.increment(amount), lastPurchaseAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  )
}

/**
 * Adds the calls a subscription includes for one billing period. Keyed by the App Store
 * transaction for that period, so the app linking it and Apple's renewal notice arriving
 * for the same period only ever add the calls once.
 */
export async function grantIncludedCallsOnce(uid: string, transactionId: string, amount: number): Promise<boolean> {
  if (amount <= 0 || !transactionId) return false
  const db = getDb()
  const grant = db.collection('supportCreditGrants').doc(transactionId)
  return db.runTransaction(async (tx) => {
    if ((await tx.get(grant)).exists) return false
    tx.set(grant, { uid, amount, reason: 'subscription_included', atMs: Date.now() })
    tx.set(ref(uid), { balance: FieldValue.increment(amount), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    return true
  })
}

/** Atomically spends one credit, or throws 402 when the member has none. */
export async function spendSupportCallCredit(uid: string): Promise<number> {
  const document = ref(uid)
  return getDb().runTransaction(async (tx) => {
    const balance = readBalance((await tx.get(document)).data())
    if (balance < 1) {
      throw new ApiError('Buy a call to book this time.', 402, 'SUPPORT_CALL_CREDIT_REQUIRED')
    }
    tx.set(document, { balance: balance - 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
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
  const credits = ref(uid)
  const refund = db.collection(REFUNDS).doc(transactionId)
  await db.runTransaction(async (tx) => {
    const [creditsSnap, refundSnap] = await Promise.all([tx.get(credits), tx.get(refund)])
    if (refundSnap.exists) return
    const balance = readBalance(creditsSnap.data())
    if (balance >= 1) tx.set(credits, { balance: balance - 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    tx.set(refund, { uid, atMs: Date.now(), creditRemoved: balance >= 1 })
  })
}

export async function listSupportRefunds(limit = 50): Promise<SupportRefund[]> {
  const snapshot = await getDb().collection(REFUNDS).orderBy('atMs', 'desc').limit(limit).get()
  return snapshot.docs.map((doc) => ({
    transactionId: doc.id,
    uid: String(doc.get('uid') ?? ''),
    atMs: Number(doc.get('atMs') ?? 0),
    creditRemoved: doc.get('creditRemoved') === true,
  }))
}
