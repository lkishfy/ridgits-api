import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

/**
 * Coach Calendly tokens are encrypted before they are stored in Firestore, so a
 * Firestore read alone never exposes them. The key comes from `SUPPORT_SECRETS_KEY`.
 */
function key(): Buffer {
  const raw = process.env.SUPPORT_SECRETS_KEY?.trim()
  if (!raw || raw.length < 16) {
    throw new Error('SUPPORT_SECRETS_KEY is not configured (use at least 16 characters)')
  }
  return createHash('sha256').update(raw).digest()
}

export function isSupportSecretsConfigured(): boolean {
  const raw = process.env.SUPPORT_SECRETS_KEY?.trim()
  return Boolean(raw && raw.length >= 16)
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.')
}

export function decryptSecret(stored: string): string {
  const [version, iv, tag, body] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !body) {
    throw new Error('Stored secret has an unknown format')
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')
}
