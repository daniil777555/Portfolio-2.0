import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { POST as upload } from '../app/api/files/route'
import { GET as listConversations, POST as createConversation } from '../app/api/conversations/route'
import { GET as conversationHistory } from '../app/api/conversations/[id]/route'
import { POST as chat } from '../app/api/chat/route'
import { POST as exportDocs } from '../app/api/docs/export/route'
import { getPool } from '../lib/db'
import { createSessionToken, encryptSecret } from '../lib/security'

const owner = 'e55970b9-d47c-43c6-b39f-b82d91586865'
const other = 'f55970b9-d47c-43c6-b39f-b82d91586865'
const first = 'a55970b9-d47c-43c6-b39f-b82d91586865'
const second = 'b55970b9-d47c-43c6-b39f-b82d91586865'
const foreign = 'c55970b9-d47c-43c6-b39f-b82d91586865'
const origin = 'http://localhost:3000'

type Message = { id: string, conversationId: string, role: 'user' | 'assistant', content: string, createdAt: string, includeInContext?: boolean }

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const cwd = process.cwd()
  const root = await mkdtemp(path.join(os.tmpdir(), 'cvai-material-chat-'))
  const keys = ['DATABASE_URL', 'JWT_SECRET', 'APP_ORIGIN', 'TYPESAFE_API_KEY', 'GEMINI_API_KEY',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'APP_ENCRYPTION_KEY'] as const
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  const originalFetch = globalThis.fetch
  let pool: ReturnType<typeof getPool> | undefined
  let queryDescriptor: PropertyDescriptor | undefined
  let connectDescriptor: PropertyDescriptor | undefined
  try {
    process.chdir(root)
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://unused.invalid/fixture',
      JWT_SECRET: 'test-only-material-chat-secret-123456',
      APP_ORIGIN: origin,
      TYPESAFE_API_KEY: 'test', GEMINI_API_KEY: 'test',
      GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test',
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64')
    })
    pool = getPool()
    queryDescriptor = Object.getOwnPropertyDescriptor(pool, 'query')
    connectDescriptor = Object.getOwnPropertyDescriptor(pool, 'connect')
    const f = await setup(root)
    Object.defineProperty(pool, 'query', { configurable: true, value: f.query })
    Object.defineProperty(pool, 'connect', { configurable: true, value: async () => f.client })
    globalThis.fetch = f.fetch as typeof fetch
    await run(f)
  } finally {
    globalThis.fetch = originalFetch
    if (pool) {
      if (queryDescriptor) Object.defineProperty(pool, 'query', queryDescriptor)
      else Reflect.deleteProperty(pool, 'query')
      if (connectDescriptor) Object.defineProperty(pool, 'connect', connectDescriptor)
      else Reflect.deleteProperty(pool, 'connect')
    }
    process.chdir(cwd)
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    await rm(root, { recursive: true, force: true })
  }
}

async function setup(root: string) {
  const conversations = [
    { id: first, user_id: owner, title: 'First', updatedAt: '2026-01-01' },
    { id: second, user_id: owner, title: 'Second', updatedAt: '2026-01-02' },
    { id: foreign, user_id: other, title: 'Private', updatedAt: '2026-01-03' }
  ]
  const messages: Message[] = []
  const files: unknown[][] = []
  const calls: { url: string, body: unknown }[] = []
  let failGemini = false
  let geminiStatus = 0
  let geminiInteractionStatus = 'completed'
  let geminiReply = '# Resume\n- Strong experience'
  let relevanceProbability = 0.99
  let failRejectionInsert = false
  let transactionMessages: Message[] = []
  const tokens = { owner: await createSessionToken(owner), other: await createSessionToken(other) }
  const connection = encryptSecret(JSON.stringify({ access_token: 'fake-access-token', expiry_date: Date.now() + 3600000 }))
  const result = (rows: unknown[]) => ({ rows, rowCount: rows.length })
  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim()
    if (normalized === 'SELECT 1 FROM users WHERE id = $1') return result([{}])
    if (normalized === 'SELECT id FROM users WHERE id = $1 FOR UPDATE') return result([{}])
    if (normalized === 'BEGIN') { transactionMessages = [...messages]; return result([]) }
    if (normalized === 'COMMIT') return result([])
    if (normalized === 'ROLLBACK') { messages.splice(0, messages.length, ...transactionMessages); return result([]) }
    if (normalized.startsWith('INSERT INTO user_files ')) { files.push(params); return result([]) }
    if (normalized.startsWith('SELECT id, title, updated_at AS "updatedAt" FROM conversations WHERE user_id')) {
      return result(conversations.filter((c) => c.user_id === params[0]).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })).reverse())
    }
    if (normalized.startsWith('SELECT id, title, updated_at AS "updatedAt" FROM conversations WHERE id')) {
      return result(conversations.filter((c) => c.id === params[0] && c.user_id === params[1]).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })))
    }
    if (normalized === 'SELECT id FROM conversations WHERE id = $1 AND user_id = $2') {
      return result(conversations.filter((c) => c.id === params[0] && c.user_id === params[1]))
    }
    if (normalized.startsWith('SELECT m.id, m.role, m.content,')) {
      assert.match(normalized, /WHERE c\.id = \$1 AND c\.user_id = \$2 ORDER BY m\.created_at ASC, CASE m\.role WHEN 'user' THEN 0 ELSE 1 END ASC, m\.id ASC$/)
      const owned = conversations.some((c) => c.id === params[0] && c.user_id === params[1])
      return result(owned ? messages.filter((m) => m.conversationId === params[0]).map(({ id, role, content, createdAt, includeInContext }) => ({ id, role, content, createdAt, includeInContext: includeInContext ?? true })) : [])
    }
    if (normalized.startsWith('SELECT role, content FROM messages WHERE conversation_id')) {
      assert.match(normalized, /LIMIT 12$/)
      assert.match(normalized, /WHERE conversation_id = \$1 AND include_in_context/)
      return result(messages.filter((m) => m.conversationId === params[0] && m.includeInContext !== false).slice(-12).reverse().map(({ role, content }) => ({ role, content })))
    }
    if (normalized.startsWith('SELECT original_name, kind, markdown_path FROM user_files')) return result([])
    if (normalized.startsWith('INSERT INTO messages (conversation_id, role, content, created_at)') ||
        normalized.startsWith('INSERT INTO messages (conversation_id, role, content, created_at, id)')) {
      const assistant = normalized.includes('SELECT id, \'assistant\'')
      const conversationId = String(params[0])
      if (assistant && !conversations.some((c) => c.id === conversationId && c.user_id === params[1])) return result([])
      const id = !assistant && params[2] ? String(params[2]) : `d55970b9-d47c-43c6-b39f-${String(messages.length + 1).padStart(12, '0')}`
      messages.push({ id, conversationId, role: assistant ? 'assistant' : 'user', content: String(params[assistant ? 2 : 1]), createdAt: '2026-01-01' })
      return result([{ id }])
    }
    if (normalized.startsWith('INSERT INTO messages (conversation_id, role, content, include_in_context, created_at)') ||
        normalized.startsWith('INSERT INTO messages (conversation_id, role, content, include_in_context, created_at, id)')) {
      const assistant = normalized.includes('VALUES ($1, \'assistant\'')
      if (assistant && failRejectionInsert) throw new Error('simulated insert failure')
      const id = !assistant && params[2] ? String(params[2]) : `d55970b9-d47c-43c6-b39f-${String(messages.length + 1).padStart(12, '0')}`
      messages.push({ id, conversationId: String(params[0]), role: assistant ? 'assistant' : 'user', content: String(params[1]), includeInContext: false, createdAt: '2026-01-01' })
      return result([{ id }])
    }
    if (normalized.startsWith('UPDATE conversations SET updated_at')) return result([])
    if (normalized.startsWith('SELECT \'CV draft.md\' AS original_name')) {
      const message = messages.find((m) => m.id === params[0] && m.role === 'assistant' &&
        m.includeInContext !== false &&
        conversations.some((c) => c.id === m.conversationId && c.user_id === params[1]))
      return result(message ? [{ original_name: 'CV draft.md', kind: 'message', markdown_path: null, content: message.content }] : [])
    }
    if (normalized === 'SELECT tokens_encrypted FROM google_docs_connections WHERE user_id = $1') return result([{ tokens_encrypted: connection }])
    throw new Error(`Unexpected fixture query: ${normalized}`)
  }
  const client = { query, release() {} }
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const rawBody = init?.body ? String(init.body) : input instanceof Request ? await input.clone().text() : ''
    const body = rawBody ? JSON.parse(rawBody) : null
    calls.push({ url, body })
    if (url === 'https://api.typesafe.ai/v1/systemone') return Response.json({ answers: { cv_relevant: { noul: relevanceProbability } } })
    if (url.includes('generativelanguage.googleapis.com')) {
      if (failGemini) throw new Error('simulated provider failure')
      if (geminiStatus) return Response.json({ error: { code: geminiStatus, message: 'synthetic secret', status: 'FAILED' } }, { status: geminiStatus })
      return Response.json({
        id: 'synthetic-interaction',
        status: geminiInteractionStatus,
        steps: [{ type: 'model_output', content: [{ type: 'text', text: geminiReply }] }]
      })
    }
    if (url === 'https://docs.googleapis.com/v1/documents') return Response.json({ documentId: 'fake-document' })
    if (url === 'https://docs.googleapis.com/v1/documents/fake-document:batchUpdate') return Response.json({})
    throw new Error(`Unexpected network request: ${url}`)
  }
  function request(url: string, options: { method?: string, user?: 'owner' | 'other' | 'none', origin?: string | null, body?: unknown } = {}) {
    const headers = new Headers()
    if (options.user !== 'none') headers.set('cookie', `cvai_session=${tokens[options.user ?? 'owner']}`)
    if (options.origin !== null) headers.set('origin', options.origin ?? origin)
    let body: BodyInit | undefined
    if (options.body instanceof FormData) body = options.body
    else if (options.body !== undefined) {
      headers.set('content-type', 'application/json')
      body = JSON.stringify(options.body)
    }
    return new NextRequest(`${origin}${url}`, { method: options.method ?? 'GET', headers, body })
  }
  return { root, conversations, messages, files, calls, query, client, fetch: fakeFetch, request, setFailGemini: (value: boolean) => { failGemini = value }, setGeminiStatus: (value: number) => { geminiStatus = value }, setGeminiInteractionStatus: (value: string) => { geminiInteractionStatus = value }, setGeminiReply: (value: string) => { geminiReply = value }, setRelevanceProbability: (value: number) => { relevanceProbability = value }, setFailRejectionInsert: (value: boolean) => { failRejectionInsert = value } }
}

test('text uploads store one editable copy with no original source', async () => {
  await fixture(async (f) => {
    for (const name of ['resume.txt', 'notes.md']) {
      const form = new FormData()
      form.set('kind', 'source')
      form.set('file', new File(['# synthetic text 📝'], name))
      const response = await upload(f.request('/api/files', { method: 'POST', body: form }))
      assert.equal(response.status, 201)
      const data = await response.json()
      assert.equal(data.preview, '# synthetic text 📝')
      assert.equal(data.file.editable, true)
      assert.deepEqual(data.file.original, { mode: 'none', contentType: null, url: null })
      const row = f.files.at(-1)!
      assert.equal(row[5], null)
      assert.equal(await readFile(path.join(f.root, 'data', String(row[4])), 'utf8'), '# synthetic text 📝')
    }
    assert.equal((await readdir(path.join(f.root, 'data', owner))).length, 2)
    assert.equal(f.calls.length, 0)
  })
})

test('full conversation history and listing are isolated by owner and conversation', async () => {
  await fixture(async (f) => {
    for (let i = 0; i < 25; i++) f.messages.push({ id: String(i), conversationId: first, role: i % 2 ? 'assistant' : 'user', content: `first-${i}`, createdAt: String(i) })
    f.messages.push({ id: 'second', conversationId: second, role: 'user', content: 'second only', createdAt: '26' })
    f.messages.push({ id: 'foreign', conversationId: foreign, role: 'assistant', content: 'private', createdAt: '27' })
    const list = await listConversations(f.request('/api/conversations'))
    assert.deepEqual((await list.json()).conversations.map((c: { id: string }) => c.id), [second, first])
    const context = (id: string) => ({ params: Promise.resolve({ id }) })
    const history = await conversationHistory(f.request(`/api/conversations/${first}`), context(first))
    assert.equal(history.status, 200)
    assert.deepEqual((await history.json()).messages.map((m: Message) => m.content), Array.from({ length: 25 }, (_, i) => `first-${i}`))
    const secondHistory = await conversationHistory(f.request(`/api/conversations/${second}`), context(second))
    assert.deepEqual((await secondHistory.json()).messages.map((m: Message) => m.content), ['second only'])
    assert.equal((await conversationHistory(f.request(`/api/conversations/${foreign}`), context(foreign))).status, 404)
    assert.equal((await conversationHistory(f.request(`/api/conversations/${first}`, { user: 'other' }), context(first))).status, 404)
    assert.equal((await conversationHistory(f.request(`/api/conversations/${first}`, { user: 'none' }), context(first))).status, 401)
  })
})

test('client message IDs are preserved for accepted, rejected and failed requests', async (t) => {
  await fixture(async (f) => {
    t.mock.method(console, 'error', () => {})
    const acceptedId = 'c55970b9-d47c-43c6-b39f-b82d91586865'
    const rejectedId = 'd55970b9-d47c-43c6-b39f-b82d91586865'
    const failedId = 'e55970b9-d47c-43c6-b39f-b82d91586865'
    const send = (clientMessageId: string) => f.request('/api/chat', {
      method: 'POST',
      body: { conversationId: first, message: 'Improve my CV', clientMessageId }
    })
    assert.equal((await chat(send('invalid'))).status, 400)
    assert.equal(f.calls.length, 0)
    const accepted = await chat(send(acceptedId))
    assert.equal((await accepted.json()).userMessageId, acceptedId)
    assert.equal(f.messages.find((message) => message.id === acceptedId)?.role, 'user')
    f.setRelevanceProbability(0)
    const rejected = await chat(send(rejectedId))
    assert.equal((await rejected.json()).userMessageId, rejectedId)
    assert.equal(f.messages.find((message) => message.id === rejectedId)?.includeInContext, false)
    f.setRelevanceProbability(0.99)
    f.setFailGemini(true)
    assert.equal((await chat(send(failedId))).status, 502)
    assert.equal(f.messages.find((message) => message.id === failedId)?.role, 'user')
  })
})

test('chat persists prompts on provider failure, isolates context, and never creates draft files', async (t) => {
  await fixture(async (f) => {
    t.mock.method(console, 'error', () => {})
    for (let i = 0; i < 14; i++) {
      f.messages.push({ id: `old-${i}`, conversationId: first, role: 'user', content: `first-context-${i}`, createdAt: String(i) })
    }
    f.messages.push({ id: 'private', conversationId: foreign, role: 'user', content: 'private context', createdAt: '1' })
    const send = (conversationId: string, extra = {}) => f.request('/api/chat', { method: 'POST', body: { conversationId, message: 'Improve my CV' }, ...extra })
    assert.equal((await chat(send(foreign))).status, 404)
    assert.equal((await chat(send(first, { origin: 'https://attacker.invalid' }))).status, 403)
    assert.equal((await chat(send(first, { origin: null }))).status, 403)
    assert.equal((await chat(send(first, { user: 'none' }))).status, 401)
    assert.equal(f.calls.length, 0)
    f.setFailGemini(true)
    const failed = await chat(send(first))
    assert.equal(failed.status, 502)
    assert.match((await failed.json()).error, /message was saved/)
    assert.equal(f.messages.at(-1)?.content, 'Improve my CV')
    assert.equal(f.messages.at(-1)?.role, 'user')
    f.setFailGemini(false)
    const success = await chat(send(second))
    assert.equal(success.status, 200)
    const reply = await success.json()
    assert.equal(reply.reply, '# Resume\n- Strong experience')
    assert.equal(f.messages.at(-1)?.id, reply.assistantMessageId)
    const gemini = f.calls.filter((c) => c.url.includes('generativelanguage.googleapis.com'))
    assert.ok(gemini.every((call) => new URL(call.url).pathname.endsWith('/interactions')))
    for (const call of gemini) {
      assert.equal((call.body as { store: boolean }).store, false)
      assert.equal(typeof (call.body as { input: unknown }).input, 'string')
      assert.equal('previous_interaction_id' in (call.body as object), false)
    }
    assert.match(JSON.stringify(gemini[0].body), /first-context-13/)
    assert.doesNotMatch(JSON.stringify(gemini[0].body), /first-context-0(?:\\n|")|private context/)
    assert.doesNotMatch(JSON.stringify(gemini.at(-1)?.body), /first-context-|private context/)
    assert.deepEqual(f.files, [])
    await assert.rejects(readdir(path.join(f.root, 'data')), { code: 'ENOENT' })
  })
})

test('empty or incomplete interactions retain the user message without saving a partial reply', async (t) => {
  await fixture(async (f) => {
    t.mock.method(console, 'error', () => {})
    const send = () => f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } })
    f.setGeminiReply('   ')
    const empty = await chat(send())
    assert.equal(empty.status, 502)
    assert.match((await empty.json()).error, /empty response.*message was saved/)
    f.setGeminiReply('partial response')
    f.setGeminiInteractionStatus('incomplete')
    const incomplete = await chat(send())
    assert.equal(incomplete.status, 502)
    assert.match((await incomplete.json()).error, /could not complete.*message was saved/)
    assert.deepEqual(f.messages.map(({ role, content }) => ({ role, content })), [
      { role: 'user', content: 'Improve my CV' },
      { role: 'user', content: 'Improve my CV' }
    ])
  })
})

test('Jev rejection persists both messages but excludes them from later Gemini context', async () => {
  await fixture(async (f) => {
    f.messages.push({ id: 'existing', conversationId: first, role: 'user', content: 'Earlier CV details', createdAt: '0' })
    f.setRelevanceProbability(0.1)
    const response = await chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Unrelated question' } }))
    assert.equal(response.status, 200)
    const rejected = await response.json()
    assert.match(rejected.reply, /I can help with CVs/)
    assert.deepEqual(f.messages.slice(-2).map(({ id, role, content, includeInContext }) => ({ id, role, content, includeInContext })), [
      { id: rejected.userMessageId, role: 'user', content: 'Unrelated question', includeInContext: false },
      { id: rejected.assistantMessageId, role: 'assistant', content: rejected.reply, includeInContext: false }
    ])
    assert.equal(f.calls.filter((call) => call.url.includes('generativelanguage.googleapis.com')).length, 0)
    const history = await conversationHistory(f.request(`/api/conversations/${first}`), { params: Promise.resolve({ id: first }) })
    const saved = (await history.json()).messages as Message[]
    assert.deepEqual(saved.slice(-2).map(({ content, includeInContext }) => ({ content, includeInContext })), [
      { content: 'Unrelated question', includeInContext: false },
      { content: rejected.reply, includeInContext: false }
    ])
    assert.equal((await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: rejected.assistantMessageId } }))).status, 404)
    f.setRelevanceProbability(0.99)
    assert.equal((await chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } }))).status, 200)
    const request = f.calls.find((call) => call.url.includes('generativelanguage.googleapis.com'))
    assert.match(JSON.stringify(request?.body), /Earlier CV details/)
    assert.doesNotMatch(JSON.stringify(request?.body), /Unrelated question|Please rephrase your request/)
  })
})

test('failed rejection insert rolls back both messages', async (t) => {
  await fixture(async (f) => {
    t.mock.method(console, 'error', () => {})
    f.setRelevanceProbability(0.1)
    f.setFailRejectionInsert(true)
    const response = await chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Unrelated question' } }))
    assert.equal(response.status, 500)
    assert.deepEqual(f.messages, [])
    assert.equal(f.calls.filter((call) => call.url.includes('generativelanguage.googleapis.com')).length, 0)
  })
})

test('Docs exports only an owned assistant message using mocked Google calls', async () => {
  await fixture(async (f) => {
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    const userMessage = 'd55970b9-d47c-43c6-b39f-000000000002'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume\n- Experience', createdAt: '1' })
    f.messages.push({ id: userMessage, conversationId: first, role: 'user', content: 'private prompt', createdAt: '2' })
    const send = (messageId: string, extra = {}) => f.request('/api/docs/export', { method: 'POST', body: { messageId }, ...extra })
    assert.equal((await exportDocs(send(assistant, { user: 'other' }))).status, 404)
    assert.equal((await exportDocs(send(userMessage))).status, 404)
    assert.equal((await exportDocs(send(assistant, { origin: null }))).status, 403)
    assert.equal((await exportDocs(send(assistant, { user: 'none' }))).status, 401)
    assert.equal(f.calls.length, 0)
    const response = await exportDocs(send(assistant))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { documentUrl: 'https://docs.google.com/document/d/fake-document/edit' })
    assert.equal(f.calls.length, 2)
    assert.deepEqual(f.calls[1].body, { requests: [{ insertText: { location: { index: 1 }, text: 'Resume\n• Experience' } }] })
  })
})

test('Gemini HTTP errors retain the prompt and report safe diagnostic categories', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    for (const [status, hint] of [[403, /credentials or permissions/], [404, /model or endpoint/], [429, /rate or quota/]] as const) {
      f.setGeminiStatus(status)
      const response = await chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } }))
      assert.equal(response.status, 502)
      assert.match((await response.json()).error, hint)
      assert.equal(f.messages.at(-1)?.content, 'Improve my CV')
      assert.equal(f.messages.at(-1)?.role, 'user')
      assert.ok(logs.some((entry) => entry.includes(`HTTP ${status}`)))
    }
    assert.doesNotMatch(logs.join('\n'), /synthetic secret|Improve my CV/)
  })
})

test('conversation creation enforces Origin before authentication', async () => {
  await fixture(async (f) => {
    for (const rejectedOrigin of [null, 'https://attacker.invalid']) {
      assert.equal((await createConversation(f.request('/api/conversations', { method: 'POST', origin: rejectedOrigin, body: { title: 'x' } }))).status, 403)
    }
    assert.equal((await createConversation(f.request('/api/conversations', { method: 'POST', user: 'none', body: { title: 'x' } }))).status, 401)
  })
})
