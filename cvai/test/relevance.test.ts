import assert from 'node:assert/strict'
import test, { afterEach, beforeEach } from 'node:test'
import {
  isCVRelevanceAccepted,
  isCVRelated,
  relevanceProbability
} from '../lib/relevance'

const originalFetch = globalThis.fetch
const originalApiKey = process.env.TYPESAFE_API_KEY
const originalNodeEnv = process.env.NODE_ENV

beforeEach(() => {
  process.env.TYPESAFE_API_KEY = 'offline-test-key'
  Reflect.deleteProperty(process.env, 'NODE_ENV')
})

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalApiKey === undefined) delete process.env.TYPESAFE_API_KEY
  else process.env.TYPESAFE_API_KEY = originalApiKey
  if (originalNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV')
  else Reflect.set(process.env, 'NODE_ENV', originalNodeEnv)
})

test('reads only valid Jev Noul probabilities', () => {
  assert.equal(relevanceProbability({ answers: { cv_relevant: { noul: 0.93 } } }), 0.93)
  assert.equal(relevanceProbability({ answers: { cv_relevant: { noul: 2 } } }), null)
  assert.equal(relevanceProbability({ answers: { other: { noul: 0.99 } } }), null)
  assert.equal(relevanceProbability(null), null)
  assert.equal(isCVRelevanceAccepted(0.79), false)
  assert.equal(isCVRelevanceAccepted(0.8), true)
  assert.equal(isCVRelevanceAccepted(null), false)
})

test('passes the user message to Jev and applies the 0.8 boundary', async () => {
  const messages: string[] = []
  let probability = 0.79

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { state?: string }
    if (body.state) messages.push(body.state)
    return new Response(
      JSON.stringify({ answers: { cv_relevant: { noul: probability } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof globalThis.fetch

  assert.equal(await isCVRelated('Review my CV'), false)
  probability = 0.8
  assert.equal(await isCVRelated('Tailor my resume'), true)
  assert.deepEqual(messages, ['Review my CV', 'Tailor my resume'])
})

test('rejects invalid or missing probabilities', async () => {
  const responses = [
    { answers: { cv_relevant: { noul: 1.1 } } },
    { answers: { cv_relevant: {} } },
    {}
  ]
  let call = 0

  globalThis.fetch = (async () => new Response(
    JSON.stringify(responses[call++]),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )) as typeof globalThis.fetch

  assert.equal(await isCVRelated('One'), false)
  assert.equal(await isCVRelated('Two'), false)
  assert.equal(await isCVRelated('Three'), false)
})

test('surfaces HTTP failures from Jev', async () => {
  globalThis.fetch = (async () => new Response(null, {
    status: 503,
    statusText: 'Service Unavailable'
  })) as typeof globalThis.fetch

  await assert.rejects(
    isCVRelated('Review my CV'),
    /TypeSafe Jev returned HTTP 503/
  )
})
