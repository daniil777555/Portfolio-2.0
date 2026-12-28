import assert from 'node:assert/strict'
import test from 'node:test'
import { createOAuthState, decryptSecret, encryptSecret, readOAuthState } from '../lib/security'

test('encrypted values round-trip and are authenticated', () => {
  const previous = process.env.APP_ENCRYPTION_KEY
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
  try {
    const encrypted = encryptSecret('gemini-secret')
    assert.notEqual(encrypted, 'gemini-secret')
    assert.equal(decryptSecret(encrypted), 'gemini-secret')
    const parts = encrypted.split(':')
    parts[3] = Buffer.from('tampered').toString('base64url')
    assert.throws(() => decryptSecret(parts.join(':')))
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY
    else process.env.APP_ENCRYPTION_KEY = previous
  }
})

test('OAuth state is purpose-bound', async () => {
  const previous = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-only-secret-for-cvai-state-tests'
  try {
    const state = await createOAuthState('login', 'nonce-1')
    assert.deepEqual(await readOAuthState(state, 'login'), { nonce: 'nonce-1' })
    assert.equal(await readOAuthState(state, 'docs'), null)
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previous
  }
})
