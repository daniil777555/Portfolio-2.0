import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'

function encryptionKey(): Buffer {
  const configured = process.env.APP_ENCRYPTION_KEY
  if (!configured) throw new Error('APP_ENCRYPTION_KEY is not configured')
  const key = Buffer.from(configured, 'base64')
  if (key.length !== 32) throw new Error('APP_ENCRYPTION_KEY must be a base64-encoded 32-byte key')
  return key
}

function jwtKey(): Uint8Array {
  const configured = process.env.JWT_SECRET
  if (!configured || Buffer.byteLength(configured) < 32) {
    throw new Error('JWT_SECRET must be at least 32 bytes')
  }
  return new TextEncoder().encode(configured)
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`
}

export function decryptSecret(encoded: string): string {
  const [version, ivText, tagText, ciphertextText, extra] = encoded.split(':')
  if (version !== 'v1' || !ivText || !tagText || ciphertextText === undefined || extra !== undefined) {
    throw new Error('Encrypted secret has an invalid format')
  }

  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final()
  ]).toString('utf8')
}

export async function createSessionToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('cvai')
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(jwtKey())
}

export async function readSessionToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, jwtKey(), { issuer: 'cvai' })
    return typeof payload.sub === 'string' ? payload.sub : null
  } catch {
    return null
  }
}

export async function createOAuthState(
  purpose: 'login' | 'docs',
  nonce: string,
  userId?: string
): Promise<string> {
  const token = new SignJWT({ purpose, nonce })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('cvai-oauth')
    .setIssuedAt()
    .setExpirationTime('10m')
  if (userId) token.setSubject(userId)
  return token.sign(jwtKey())
}

export async function readOAuthState(
  state: string,
  purpose: 'login' | 'docs'
): Promise<{ nonce: string, userId?: string } | null> {
  try {
    const { payload } = await jwtVerify(state, jwtKey(), { issuer: 'cvai-oauth' })
    if (payload.purpose !== purpose || typeof payload.nonce !== 'string') return null
    return {
      nonce: payload.nonce,
      ...(typeof payload.sub === 'string' ? { userId: payload.sub } : {})
    }
  } catch {
    return null
  }
}
