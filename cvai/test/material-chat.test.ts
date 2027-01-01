import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { OAuth2Client } from 'google-auth-library'
import { DataSource, type FindOneOptions, type FindOptionsWhere, type Repository } from 'typeorm'
import { GET as listFiles, POST as upload } from '../app/api/files/route'
import { GET as listConversations, POST as createConversation } from '../app/api/conversations/route'
import { GET as conversationHistory } from '../app/api/conversations/[id]/route'
import { GET as session } from '../app/api/auth/session/route'
import { GET as settings } from '../app/api/settings/route'
import { GET as chatHistory, POST as chat } from '../app/api/chat/route'
import { POST as exportDocs } from '../app/api/docs/export/route'
import { POST as exportPdf } from '../app/api/pdf/export/route'
import { decodeCursor } from '../lib/cursor'
import { extractAssistantResponse, serializeAssistantResponse } from '../lib/assistant-response'
import { getPool } from '../lib/db'
import { ConversationEntity, type ConversationRecord } from '../lib/entities/conversation'
import { GoogleDocsConnectionEntity, type GoogleDocsConnectionRecord } from '../lib/entities/google-docs-connection'
import { UserFileEntity, type UserFileRecord } from '../lib/entities/user-file'
import { UserEntity, type UserRecord } from '../lib/entities/user'
import { getOrmDataSource } from '../lib/orm'
import { createSessionToken, encryptSecret } from '../lib/security'

const owner = 'e55970b9-d47c-43c6-b39f-b82d91586865'
const other = 'f55970b9-d47c-43c6-b39f-b82d91586865'
const first = 'a55970b9-d47c-43c6-b39f-b82d91586865'
const second = 'b55970b9-d47c-43c6-b39f-b82d91586865'
const foreign = 'c55970b9-d47c-43c6-b39f-b82d91586865'
const missingUser = 'd55970b9-d47c-43c6-b39f-b82d91586865'
const origin = 'http://localhost:3000'
const nativeFetch = globalThis.fetch

type Message = { id: string, conversationId: string, role: 'user' | 'assistant', content: string, createdAt: string, includeInContext?: boolean }

type RepositoryFixture = {
  userExists: (where: FindOptionsWhere<UserRecord>) => Promise<boolean>
  userFind: (options: FindOneOptions<UserRecord>) => Promise<UserRecord | null>
  conversationExists: (where: FindOptionsWhere<ConversationRecord>) => Promise<boolean>
  conversationFind: (options: FindOneOptions<ConversationRecord>) => Promise<ConversationRecord | null>
  userFileFind: (options: FindOneOptions<UserFileRecord>) => Promise<UserFileRecord | null>
  docsConnectionExists: (where: FindOptionsWhere<GoogleDocsConnectionRecord>) => Promise<boolean>
  docsConnectionFind: (options: FindOneOptions<GoogleDocsConnectionRecord>) => Promise<GoogleDocsConnectionRecord | null>
}

let activeRepositories: RepositoryFixture | undefined
let ormInitializationCount = 0

Object.defineProperty(DataSource.prototype, 'initialize', {
  configurable: true,
  value: async function (this: DataSource) {
    ormInitializationCount += 1
    assert.equal(this.options.synchronize, false)
    assert.equal(this.options.migrationsRun, false)
    assert.deepEqual(this.options.migrations, [])
    assert.deepEqual(this.options.entities, [
      ConversationEntity, UserEntity, UserFileEntity, GoogleDocsConnectionEntity
    ])
    assert.equal('installExtensions' in this.options ? this.options.installExtensions : undefined, false)
    assert.equal('extra' in this.options ? this.options.extra?.max : undefined, 5)
    return this
  }
})
Object.defineProperty(DataSource.prototype, 'getRepository', {
  configurable: true,
  value: function (target: unknown) {
    if (!activeRepositories) throw new Error('TypeORM repository fixture is not configured')
    if (target === UserEntity) {
      return {
        existsBy: (where: FindOptionsWhere<UserRecord>) => activeRepositories!.userExists(where),
        findOne: (options: FindOneOptions<UserRecord>) => activeRepositories!.userFind(options)
      } as unknown as Repository<UserRecord>
    }
    if (target === ConversationEntity) {
      return {
        existsBy: (where: FindOptionsWhere<ConversationRecord>) => activeRepositories!.conversationExists(where),
        findOne: (options: FindOneOptions<ConversationRecord>) => activeRepositories!.conversationFind(options)
      } as unknown as Repository<ConversationRecord>
    }
    if (target === UserFileEntity) {
      return {
        findOne: (options: FindOneOptions<UserFileRecord>) => activeRepositories!.userFileFind(options)
      } as unknown as Repository<UserFileRecord>
    }
    if (target === GoogleDocsConnectionEntity) {
      return {
        existsBy: (where: FindOptionsWhere<GoogleDocsConnectionRecord>) => activeRepositories!.docsConnectionExists(where),
        findOne: (options: FindOneOptions<GoogleDocsConnectionRecord>) => activeRepositories!.docsConnectionFind(options)
      } as unknown as Repository<GoogleDocsConnectionRecord>
    }
    throw new Error('Unexpected TypeORM entity target')
  }
})
Object.defineProperty(DataSource.prototype, 'query', {
  configurable: true,
  value: async function () {
    throw new Error('Raw SQL through TypeORM is not expected in this fixture')
  }
})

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
    activeRepositories = f.repositories
    Object.defineProperty(pool, 'query', { configurable: true, value: f.query })
    Object.defineProperty(pool, 'connect', { configurable: true, value: async () => f.client })
    globalThis.fetch = f.fetch as typeof fetch
    await run(f)
  } finally {
    globalThis.fetch = originalFetch
    activeRepositories = undefined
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
  const listedFiles: {
    id: string
    user_id: string
    originalName: string
    kind: string
    createdAt: string
    markdownPath: string
    source_path: string | null
  }[] = []
  const calls: { url: string, body: unknown }[] = []
  let failGemini = false
  let geminiStatus = 0
  let geminiInteractionStatus = 'completed'
  let geminiReply = JSON.stringify([{ type: 'CV', content: [{ type: 'header', content: '# Resume\n- Strong experience' }] }])
  let relevanceProbability = 0.99
  let failRejectionInsert = false
  let googleCreateStatus = 0
  let googleUpdateStatus = 0
  let googleErrorBody: unknown = { error: {} }
  let transactionMessages: Message[] = []
  const tokens = {
    owner: await createSessionToken(owner),
    other: await createSessionToken(other),
    missing: await createSessionToken(missingUser)
  }
  let connection = encryptSecret(JSON.stringify({ access_token: 'fake-access-token', expiry_date: Date.now() + 3600000 }))
  const result = (rows: unknown[]) => ({ rows, rowCount: rows.length })
  const cursorTimestamp = (value: string) => {
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value)) return value
    if (/^\d+$/.test(value)) return `2020-01-01T00:00:${value.padStart(2, '0')}.000000Z`
    return `${new Date(value).toISOString().slice(0, 23)}000Z`
  }
  const compareTimestamp = (a: string, b: string) => {
    if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) - Number(b)
    return cursorTimestamp(a).localeCompare(cursorTimestamp(b))
  }
  const compareUuid = (a: string, b: string) => a.localeCompare(b)
  const roleRank = (role: 'user' | 'assistant') => role === 'user' ? 0 : 1
  const compareMessage = (a: Message, b: Message) =>
    compareTimestamp(a.createdAt, b.createdAt) ||
    roleRank(a.role) - roleRank(b.role) ||
    compareUuid(a.id, b.id)
  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim()
    if (normalized === 'SELECT id FROM users WHERE id = $1 FOR UPDATE') return result([{}])
    if (normalized === 'BEGIN') { transactionMessages = [...messages]; return result([]) }
    if (normalized === 'COMMIT') return result([])
    if (normalized === 'ROLLBACK') { messages.splice(0, messages.length, ...transactionMessages); return result([]) }
    if (normalized.startsWith('INSERT INTO user_files ')) { files.push(params); return result([]) }
    if (normalized.startsWith('SELECT id, title, to_char(updated_at AT TIME ZONE')) {
      const cursorAt = params[1] ? String(params[1]) : null
      const cursorId = params[2] ? String(params[2]) : null
      const rows = conversations.filter((conversation) => conversation.user_id === params[0] && (
        cursorAt === null ||
        compareTimestamp(conversation.updatedAt, cursorAt) < 0 ||
        (compareTimestamp(conversation.updatedAt, cursorAt) === 0 && compareUuid(conversation.id, cursorId!) < 0)
      )).sort((a, b) => compareTimestamp(b.updatedAt, a.updatedAt) || compareUuid(b.id, a.id))
        .slice(0, Number(params[3]))
        .map(({ id, title, updatedAt }) => ({
          id, title, updatedAt: cursorTimestamp(updatedAt), cursorAt: cursorTimestamp(updatedAt)
        }))
      return result(rows)
    }
    if (normalized === 'SELECT id FROM conversations WHERE id = $1 AND user_id = $2') {
      return result(conversations.filter((conversation) =>
        conversation.id === params[0] && conversation.user_id === params[1]
      ))
    }
    if (normalized.startsWith('SELECT id, original_name AS "originalName", kind, created_at AS "createdAt", source_path,')) {
      const cursorAt = params[1] ? String(params[1]) : null
      const cursorId = params[2] ? String(params[2]) : null
      const rows = listedFiles.filter((file) => file.user_id === params[0] && file.kind !== 'draft' && (
        cursorAt === null ||
        compareTimestamp(file.createdAt, cursorAt) < 0 ||
        (compareTimestamp(file.createdAt, cursorAt) === 0 && compareUuid(file.id, cursorId!) < 0)
      )).sort((a, b) => compareTimestamp(b.createdAt, a.createdAt) || compareUuid(b.id, a.id))
        .slice(0, Number(params[3]))
        .map(({ id, originalName, kind, createdAt, source_path }) => ({
          id, originalName, kind, createdAt: new Date(createdAt), source_path,
          cursorAt: cursorTimestamp(createdAt)
        }))
      return result(rows)
    }
    if (normalized.startsWith('SELECT m.id, m.role, m.content,')) {
      assert.match(normalized, /WHERE c\.id = \$1 AND c\.user_id = \$2 AND \(\$3::timestamptz IS NULL OR/)
      assert.match(normalized, /ORDER BY m\.created_at DESC, CASE m\.role WHEN 'user' THEN 0 ELSE 1 END DESC, m\.id DESC LIMIT \$6$/)
      const owned = conversations.some((c) => c.id === params[0] && c.user_id === params[1])
      const cursor = params[2] ? {
        createdAt: String(params[2]),
        role: Number(params[3]) === 0 ? 'user' as const : 'assistant' as const,
        id: String(params[4])
      } : null
      const cursorCompare = (message: Message) => compareTimestamp(message.createdAt, cursor!.createdAt) ||
        roleRank(message.role) - roleRank(cursor!.role) ||
        compareUuid(message.id, cursor!.id)
      return result(owned
        ? messages.filter((m) => m.conversationId === params[0] && (!cursor || cursorCompare(m) < 0))
          .sort((a, b) => compareMessage(b, a))
          .slice(0, Number(params[5]))
          .map(({ id, role, content, createdAt, includeInContext }) => ({
            id, role, content, createdAt: /^\d+$/.test(createdAt)
              ? new Date(Number(createdAt) * 1000)
              : new Date(createdAt),
            includeInContext: includeInContext ?? true,
            cursorAt: cursorTimestamp(createdAt)
          }))
        : [])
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
    if (normalized.startsWith('SELECT \'CV draft.md\' AS original_name') || normalized.startsWith('SELECT m.content FROM messages m JOIN conversations')) {
      const message = messages.find((m) => m.id === params[0] && m.role === 'assistant' &&
        m.includeInContext !== false &&
        conversations.some((c) => c.id === m.conversationId && c.user_id === params[1]))
      return result(message ? [{ original_name: 'CV draft.md', kind: 'message', markdown_path: null, content: message.content }] : [])
    }
    throw new Error(`Unexpected fixture query: ${normalized}`)
  }
  const findConversation = async (options: FindOneOptions<ConversationRecord>) => {
    const where = options.where as { id?: string, userId?: string }
    const isChatLatest = !where.id
    assert.deepEqual(options.select, isChatLatest
      ? { id: true, title: true }
      : { id: true, title: true, updatedAt: true })
    assert.equal(options.relations ? Object.keys(options.relations).length : 0, 0)
    if (isChatLatest) {
      assert.deepEqual(where, { userId: owner })
      assert.deepEqual(options.order, { updatedAt: 'DESC', id: 'DESC' })
    } else {
      assert.deepEqual(Object.keys(where).sort(), ['id', 'userId'])
    }
    const ownedRows = conversations.filter((conversation) =>
      (!where.id || conversation.id === where.id) &&
      (!where.userId || conversation.user_id === where.userId)
    )
    const row = isChatLatest
      ? ownedRows.sort((a, b) => compareTimestamp(b.updatedAt, a.updatedAt) || compareUuid(b.id, a.id))[0]
      : ownedRows[0]
    return row
      ? { id: row.id, title: row.title, userId: row.user_id, updatedAt: new Date(row.updatedAt) }
      : null
  }
  const users: UserRecord[] = [
    { id: owner, email: 'owner@example.test', displayName: 'Owner' },
    { id: other, email: 'other@example.test', displayName: 'Other' }
  ]
  const repositoryFixture: RepositoryFixture = {
    userExists: async (where) => {
      assert.deepEqual(Object.keys(where), ['id'])
      return users.some((user) => user.id === where.id)
    },
    userFind: async (options) => {
      assert.deepEqual(options.select, { email: true, displayName: true })
      const where = options.where as { id: string }
      const user = users.find((candidate) => candidate.id === where.id)
      return user ? { ...user } : null
    },
    conversationExists: async (where) => {
      const criteria = where as { id: string, userId: string }
      assert.deepEqual(Object.keys(criteria).sort(), ['id', 'userId'])
      return conversations.some((row) => row.id === criteria.id && row.user_id === criteria.userId)
    },
    conversationFind: findConversation,
    userFileFind: async (options) => {
      const where = options.where as { id: string, userId: string }
      assert.deepEqual(options.select, { originalName: true, kind: true, markdownPath: true })
      const file = listedFiles.find((row) => row.id === where.id && row.user_id === where.userId)
      return file ? {
        id: file.id, userId: file.user_id, originalName: file.originalName, kind: file.kind,
        markdownPath: file.markdownPath, sourcePath: file.source_path
      } : null
    },
    docsConnectionExists: async (where) => {
      const criteria = where as { userId: string }
      assert.deepEqual(Object.keys(criteria), ['userId'])
      return criteria.userId === owner
    },
    docsConnectionFind: async (options) => {
      const where = options.where as { userId: string }
      assert.deepEqual(options.select, { tokensEncrypted: true })
      return where.userId === owner ? { userId: owner, tokensEncrypted: connection } : null
    }
  }
  const client = { query, release() {} }
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith('data:')) return nativeFetch(input, init)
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
    if (url === 'https://docs.googleapis.com/v1/documents') {
      if (googleCreateStatus) return Response.json(googleErrorBody, { status: googleCreateStatus })
      return Response.json({ documentId: 'fake-document' })
    }
    if (url === 'https://docs.googleapis.com/v1/documents/fake-document:batchUpdate') {
      if (googleUpdateStatus) return Response.json(googleErrorBody, { status: googleUpdateStatus })
      return Response.json({})
    }
    throw new Error(`Unexpected network request: ${url}`)
  }
  function request(url: string, options: { method?: string, user?: 'owner' | 'other' | 'missing' | 'none', origin?: string | null, body?: unknown } = {}) {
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
  return { root, conversations, messages, files, listedFiles, calls, query, repositories: repositoryFixture, client, fetch: fakeFetch, request, setFailGemini: (value: boolean) => { failGemini = value }, setGeminiStatus: (value: number) => { geminiStatus = value }, setGeminiInteractionStatus: (value: string) => { geminiInteractionStatus = value }, setGeminiReply: (value: string) => { geminiReply = value }, setRelevanceProbability: (value: number) => { relevanceProbability = value }, setFailRejectionInsert: (value: boolean) => { failRejectionInsert = value }, setGoogleCreateStatus: (value: number) => { googleCreateStatus = value }, setGoogleUpdateStatus: (value: number) => { googleUpdateStatus = value }, setGoogleErrorBody: (value: unknown) => { googleErrorBody = value }, setGoogleTokens: (value: unknown) => { connection = encryptSecret(JSON.stringify(value)) } }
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

test('conversation repository projection maps columns and remains owner-scoped', async () => {
  assert.equal(ConversationEntity.options.tableName, 'conversations')
  assert.equal(ConversationEntity.options.columns.userId?.name, 'user_id')
  assert.equal(ConversationEntity.options.columns.updatedAt?.name, 'updated_at')

  await fixture(async (f) => {
    const context = (id: string) => ({ params: Promise.resolve({ id }) })
    const response = await conversationHistory(f.request(`/api/conversations/${first}`), context(first))
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.deepEqual(data.conversation, {
      id: first, title: 'First', updatedAt: '2026-01-01T00:00:00.000Z'
    })
    assert.deepEqual(data.messages, [])
    assert.equal(data.nextCursor, null)

    const foreign = await conversationHistory(f.request(`/api/conversations/${first}`, { user: 'other' }), context(first))
    assert.equal(foreign.status, 404)
  })
})

test('repository entity schemas map the database columns used by simple reads', () => {
  assert.equal(UserEntity.options.columns.displayName?.name, 'display_name')
  assert.equal(UserFileEntity.options.columns.userId?.name, 'user_id')
  assert.equal(UserFileEntity.options.columns.originalName?.name, 'original_name')
  assert.equal(UserFileEntity.options.columns.markdownPath?.name, 'markdown_path')
  assert.equal(GoogleDocsConnectionEntity.options.columns.userId?.name, 'user_id')
  assert.equal(GoogleDocsConnectionEntity.options.columns.tokensEncrypted?.name, 'tokens_encrypted')
})

test('session and settings repositories preserve identity projection and per-user connection state', async () => {
  await fixture(async (f) => {
    const ownSession = await session(f.request('/api/auth/session'))
    assert.deepEqual(await ownSession.json(), {
      user: { email: 'owner@example.test', name: 'Owner' }
    })
    const ownSettings = await settings(f.request('/api/settings'))
    assert.deepEqual(await ownSettings.json(), { docsConnected: true })

    const otherSettings = await settings(f.request('/api/settings', { user: 'other' }))
    assert.deepEqual(await otherSettings.json(), { docsConnected: false })
    const anonymousSession = await session(f.request('/api/auth/session', { user: 'none' }))
    assert.deepEqual(await anonymousSession.json(), { user: null })
    const missingUserSession = await session(f.request('/api/auth/session', { user: 'missing' }))
    assert.deepEqual(await missingUserSession.json(), { user: null })
  })
})

test('chat home selects the latest owned conversation through its repository', async () => {
  await fixture(async (f) => {
    const response = await chatHistory(f.request('/api/chat'))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      conversationId: second,
      title: 'Second',
      messages: [],
      nextCursor: null
    })
  })
})

test('database pools and ORM initialization are reused per process', async () => {
  await fixture(async () => {
    const firstDataSource = await getOrmDataSource()
    const secondDataSource = await getOrmDataSource()
    const firstPool = getPool()
    const secondPool = getPool()

    assert.strictEqual(firstDataSource, secondDataSource)
    assert.strictEqual(firstPool, secondPool)
    assert.equal(ormInitializationCount, 1)
  })
})

test('conversation and material lists use fixed pages with stable cursors and tenant scoping', async () => {
  await fixture(async (f) => {
    const uuid = (number: number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
    for (let i = 1; i <= 31; i++) {
      f.conversations.push({
        id: uuid(i), user_id: owner, title: `Conversation ${i}`,
        updatedAt: '2026-02-01T00:00:00.123456Z'
      })
    }

    const firstConversations = await listConversations(f.request('/api/conversations'))
    const firstConversationPage = await firstConversations.json()
    assert.equal(firstConversationPage.conversations.length, 30)
    assert.equal(typeof firstConversationPage.nextCursor, 'string')

    const conversationCursor = firstConversationPage.nextCursor
    const secondConversationPage = await listConversations(f.request(`/api/conversations?cursor=${encodeURIComponent(conversationCursor)}`))
    const secondConversationPayload = await secondConversationPage.json()
    assert.equal(secondConversationPayload.conversations.length, 3)
    assert.equal(secondConversationPayload.nextCursor, null)
    assert.equal(new Set([
      ...firstConversationPage.conversations.map((conversation: { id: string }) => conversation.id),
      ...secondConversationPayload.conversations.map((conversation: { id: string }) => conversation.id)
    ]).size, 33)

    for (let i = 1; i <= 12; i++) {
      f.listedFiles.push({
        id: uuid(100 + i), user_id: owner, originalName: `material-${i}.md`, kind: 'source',
        createdAt: '2026-03-01T12:30:45.123456Z', markdownPath: `${owner}/${uuid(100 + i)}.md`, source_path: null
      })
    }
    f.listedFiles.push({
      id: uuid(999), user_id: other, originalName: 'private.md', kind: 'source',
      createdAt: '2026-03-02T12:30:45.123456Z', markdownPath: `${other}/${uuid(999)}.md`, source_path: null
    })

    const firstFiles = await listFiles(f.request('/api/files'))
    const firstFilePage = await firstFiles.json()
    assert.equal(firstFilePage.files.length, 10)
    assert.equal(typeof firstFilePage.nextCursor, 'string')
    assert.equal('source_path' in firstFilePage.files[0], false)

    const secondFiles = await listFiles(f.request(`/api/files?cursor=${encodeURIComponent(firstFilePage.nextCursor)}`))
    const secondFilePage = await secondFiles.json()
    assert.equal(secondFilePage.files.length, 2)
    assert.equal(secondFilePage.nextCursor, null)
    assert.equal(new Set([...firstFilePage.files, ...secondFilePage.files].map((file: { id: string }) => file.id)).size, 12)
  })
})

test('conversation list keeps microsecond updatedAt distinct and cursor order exact within one millisecond', async () => {
  await fixture(async (f) => {
    const uuid = (number: number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
    for (let i = 1; i <= 29; i++) {
      f.conversations.push({
        id: uuid(i), user_id: owner, title: `Conversation ${i}`,
        updatedAt: '2026-02-01T00:00:00.500000Z'
      })
    }
    f.conversations.push(
      { id: uuid(30), user_id: owner, title: 'Later microsecond', updatedAt: '2026-02-01T00:00:00.123457Z' },
      { id: uuid(31), user_id: owner, title: 'Earlier microsecond', updatedAt: '2026-02-01T00:00:00.123456Z' }
    )

    const firstPageResponse = await listConversations(f.request('/api/conversations'))
    const firstPage = await firstPageResponse.json()
    const laterMicrosecond = firstPage.conversations.find((conversation: { id: string }) => conversation.id === uuid(30))
    assert.equal(laterMicrosecond.updatedAt, '2026-02-01T00:00:00.123457Z')
    assert.deepEqual(decodeCursor(firstPage.nextCursor, 'conversations'), {
      at: '2026-02-01T00:00:00.123457Z',
      id: uuid(30)
    })

    const secondPageResponse = await listConversations(
      f.request(`/api/conversations?cursor=${encodeURIComponent(firstPage.nextCursor)}`)
    )
    const secondPage = await secondPageResponse.json()
    const earlierMicrosecond = secondPage.conversations.find((conversation: { id: string }) => conversation.id === uuid(31))
    assert.equal(earlierMicrosecond.updatedAt, '2026-02-01T00:00:00.123456Z')
  })
})

test('history pages keep exact timestamp, user-first, and ID ordering across page boundaries', async () => {
  await fixture(async (f) => {
    const uuid = (number: number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
    const timestamp = '2026-04-05T06:07:08.123456Z'
    for (let i = 1; i <= 52; i++) {
      f.messages.push({
        id: uuid(i), conversationId: first, role: i % 2 ? 'assistant' : 'user',
        content: `message-${i}`, createdAt: timestamp
      })
    }

    const context = (id: string) => ({ params: Promise.resolve({ id }) })
    const firstPageResponse = await conversationHistory(f.request(`/api/conversations/${first}`), context(first))
    const firstPage = await firstPageResponse.json()
    assert.equal(firstPage.messages.length, 50)
    assert.equal(typeof firstPage.nextCursor, 'string')
    assert.deepEqual(decodeCursor(firstPage.nextCursor, 'messages'), {
      at: timestamp,
      id: uuid(6),
      role: 'user'
    })

    const secondPageResponse = await conversationHistory(
      f.request(`/api/conversations/${first}?cursor=${encodeURIComponent(firstPage.nextCursor)}`),
      context(first)
    )
    const secondPage = await secondPageResponse.json()
    assert.equal(secondPage.messages.length, 2)
    assert.equal(secondPage.nextCursor, null)
    const allMessages = [...firstPage.messages, ...secondPage.messages]
    assert.equal(new Set(allMessages.map((message: Message) => message.id)).size, 52)
    assert.deepEqual(
      [...secondPage.messages, ...firstPage.messages].map((message: Message) => message.id),
      [...f.messages].sort((a, b) => compareTestMessages(a, b)).map((message) => message.id)
    )
    assert.deepEqual(secondPage.messages.map((message: Message) => message.content), ['message-2', 'message-4'])
  })
})

test('chat history pages stay bound to the returned conversation across latest-conversation changes', async () => {
  await fixture(async (f) => {
    const uuid = (number: number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
    const timestamp = '2026-04-05T06:07:08.123456Z'
    for (let i = 1; i <= 57; i++) {
      f.messages.push({
        id: uuid(i), conversationId: second, role: i % 2 ? 'assistant' : 'user',
        content: `chat-message-${i}`, createdAt: timestamp
      })
    }

    const firstPageResponse = await chatHistory(f.request('/api/chat'))
    assert.equal(firstPageResponse.status, 200)
    const firstPage = await firstPageResponse.json()
    assert.equal(firstPage.conversationId, second)
    assert.equal(firstPage.title, 'Second')
    assert.equal(firstPage.messages.length, 50)
    assert.equal(typeof firstPage.nextCursor, 'string')
    assert.deepEqual(decodeCursor(firstPage.nextCursor, 'messages'), {
      at: timestamp,
      id: uuid(16),
      role: 'user'
    })

    f.conversations.push({
      id: uuid(100), user_id: owner, title: 'New latest conversation',
      updatedAt: '2027-01-01T00:00:00.000000Z'
    })
    const secondPageResponse = await chatHistory(f.request(
      `/api/chat?conversationId=${second}&cursor=${encodeURIComponent(firstPage.nextCursor)}`
    ))
    const secondPage = await secondPageResponse.json()
    assert.equal(secondPage.conversationId, second)
    assert.equal(secondPage.title, 'Second')
    assert.equal(secondPage.messages.length, 7)
    assert.equal(secondPage.nextCursor, null)
    assert.deepEqual(
      [...secondPage.messages, ...firstPage.messages].map((message: Message) => message.id),
      [...f.messages].sort(compareTestMessages).map((message) => message.id)
    )

    assert.equal((await chatHistory(f.request(`/api/chat?cursor=${encodeURIComponent(firstPage.nextCursor)}`))).status, 400)
    assert.equal((await chatHistory(f.request('/api/chat?conversationId=not-a-uuid'))).status, 400)
    assert.equal((await chatHistory(f.request('/api/chat?conversationId='))).status, 400)
    assert.equal((await chatHistory(f.request(`/api/chat?conversationId=${foreign}`))).status, 404)
    assert.equal((await chatHistory(f.request(`/api/chat?conversationId=${second}&cursor=bad`))).status, 400)
  })
})

function compareTestMessages(a: Message, b: Message) {
  const roleRank = (message: Message) => message.role === 'user' ? 0 : 1
  return a.createdAt.localeCompare(b.createdAt) ||
    roleRank(a) - roleRank(b) ||
    a.id.localeCompare(b.id)
}

test('invalid, cross-endpoint, and duplicate cursors return 400', async () => {
  await fixture(async (f) => {
    const bad = await listConversations(f.request('/api/conversations?cursor=not-a-valid-cursor'))
    assert.equal(bad.status, 400)

    const duplicate = await listFiles(f.request('/api/files?cursor=abc&cursor=def'))
    assert.equal(duplicate.status, 400)

    const uuid = '00000000-0000-4000-8000-000000000001'
    const wrongKindCursor = Buffer.from(JSON.stringify({
      v: 1, k: 'files', t: '2026-04-05T06:07:08.123456Z', i: uuid
    })).toString('base64url')
    const invalidTimestampCursor = Buffer.from(JSON.stringify({
      v: 1, k: 'files', t: '2026-02-31T06:07:08.123456Z', i: uuid
    })).toString('base64url')
    assert.equal((await listFiles(f.request(`/api/files?cursor=${encodeURIComponent(invalidTimestampCursor)}`))).status, 400)
    const context = (id: string) => ({ params: Promise.resolve({ id }) })
    const wrongKind = await conversationHistory(
      f.request(`/api/conversations/${first}?cursor=${encodeURIComponent(wrongKindCursor)}`),
      context(first)
    )
    assert.equal(wrongKind.status, 400)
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
    const invalid = await chat(send('invalid'))
    assert.equal(invalid.status, 400)
    assert.deepEqual(await invalid.json(), {
      error: 'Your message could not be sent. Enter up to 4,000 characters, or reload the page and try again.'
    })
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
    const emptyBody = await empty.json()
    assert.match(emptyBody.error, /empty response.*message was saved/)
    assert.equal(emptyBody.rawReply, '   ')
    f.setGeminiReply('partial response')
    f.setGeminiInteractionStatus('incomplete')
    const incomplete = await chat(send())
    assert.equal(incomplete.status, 502)
    const incompleteBody = await incomplete.json()
    assert.match(incompleteBody.error, /could not complete.*message was saved/)
    assert.equal(incompleteBody.rawReply, 'partial response')
    assert.deepEqual(f.messages.map(({ role, content }) => ({ role, content })), [
      { role: 'user', content: 'Improve my CV' },
      { role: 'user', content: 'Improve my CV' }
    ])
  })
})

test('structured replies are stored, exposed as Markdown, and reused as flattened context', async () => {
  await fixture(async (f) => {
    const docs = [
      { type: 'Other' as const, content: 'Here is the draft.' },
      { type: 'CV' as const, content: [
        { type: 'header' as const, content: '# Name' },
        { type: 'experience' as const, content: '## Expérience\n- Work' }
      ] },
      { type: 'CoverLetter' as const, content: 'Dear team' }
    ]
    const markdown = 'Here is the draft.\n\n# Name\n\n## Expérience\n- Work\n\nDear team'
    const options = [{ index: 0, type: 'Other' }, { index: 1, type: 'CV' }, { index: 2, type: 'CoverLetter' }]
    f.messages.push({ id: 'legacy', conversationId: first, role: 'assistant', content: '# Old draft', createdAt: '0' })
    const userContent = serializeAssistantResponse(docs)
    f.messages.push({ id: 'user-json', conversationId: first, role: 'user', content: userContent, createdAt: '1' })
    const rawReply = ` \n${JSON.stringify(docs, null, 2)}\n `
    f.setGeminiReply(rawReply)
    const send = () => f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } })
    const response = await chat(send())
    assert.equal(response.status, 200)
    const sent = await response.json()
    assert.equal(sent.reply, markdown)
    assert.equal(sent.rawReply, rawReply)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(extractAssistantResponse(f.messages.at(-1)!.content), docs)

    for (const history of [
      await chatHistory(f.request(`/api/chat?conversationId=${first}`)),
      await conversationHistory(f.request(`/api/conversations/${first}`), { params: Promise.resolve({ id: first }) })
    ]) {
      assert.equal(history.status, 200)
      const body = await history.json()
      const saved = body.messages.find((item: Message) => item.id === sent.assistantMessageId)
      assert.equal(saved.content, markdown)
      assert.deepEqual(saved.exportOptions, options)
      const legacy = body.messages.find((item: Message) => item.id === 'legacy')
      assert.equal(legacy.content, '# Old draft')
      assert.equal('exportOptions' in legacy, false)
      const user = body.messages.find((item: Message) => item.id === 'user-json')
      assert.equal(user.content, userContent)
      assert.equal('exportOptions' in user, false)
    }

    assert.equal((await chat(send())).status, 200)
    const request = f.calls.filter((call) => call.url.includes('generativelanguage.googleapis.com')).at(-1)!
    const input = (request.body as { input: string }).input
    assert.ok(input.includes(`assistant: ${markdown}`))
    assert.ok(input.includes('assistant: # Old draft'))
    assert.ok(input.includes('each non-header CV block with a Markdown heading'))
    assert.ok(input.includes('do not force English section labels'))
    assert.ok(input.includes('Never invent employers'))
    assert.ok(input.includes('Put each heading on its own line'))
    assert.ok(input.includes('Separate paragraphs with blank lines'))
    assert.ok(input.includes('Put each bullet or numbered list item on its own line'))
    assert.ok(input.includes('the location as plain text in the form "city, country"'))
    assert.ok(input.includes('followed on a new line by contacts and links'))
    assert.ok(input.includes('then the employment dates as plain text on a new line'))
    assert.ok(input.includes('# Name\\n\\n# Job title\\n\\nCity, Country\\n\\nContacts and links'))
    assert.ok(input.includes('## Experience\\n\\n**Job title**\\n\\n**Company**\\n\\nEmployment dates'))
    assert.ok(input.includes('user: ' + userContent))
    const format = (request.body as { response_format: { type: string, mime_type: string } }).response_format
    assert.equal(format.type, 'text')
    assert.equal(format.mime_type, 'application/json')
  })
})

test('invalid Gemini JSON or schema keeps the user message and reports safe diagnostics', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: unknown) => { logs.push(String(message)) })
    const send = () => f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } })
    for (const output of [
      'not JSON secret',
      '[{"type":"CV","content":"secret"}]',
      '[]',
      '[{"type":"CV","content":[]}]',
      '[{"type":"CV","content":[{"type":"header","content":" \\n " }]}]',
      '[{"type":"CoverLetter","content":"  "}]',
      '[{"type":"Other","content":"\\t"}]'
    ]) {
      f.setGeminiReply(output)
      const response = await chat(send())
      assert.equal(response.status, 502)
      const body = await response.json()
      assert.match(body.error, /invalid response.*message was saved/)
      assert.equal(body.rawReply, output)
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    assert.deepEqual(f.messages.map((message) => message.role), Array(7).fill('user'))
    assert.match(logs[0], /invalid JSON/)
    assert.match(logs[1], /schema:/)
    assert.doesNotMatch(logs.join('\n'), /secret/)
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

test('PDF export downloads only an owned selected assistant document without Google access', async () => {
  await fixture(async (f) => {
    const messageId = 'a55970b9-d47c-43c6-b39f-000000000010'
    const content = serializeAssistantResponse([
      { type: 'CV', content: [{ type: 'header', content: '# Résumé Иван Παπαδόπουλος' }] },
      { type: 'CoverLetter', content: '# Letter\n\nHello team.' }
    ])
    f.messages.push({ id: messageId, conversationId: first, role: 'assistant', content, createdAt: '1' })
    const request = (body: unknown, user: 'owner' | 'other' | 'none' = 'owner') =>
      f.request('/api/pdf/export', { method: 'POST', body, user })

    assert.equal((await exportPdf(request({ messageId }, 'none'))).status, 401)
    assert.equal((await exportPdf(request({ messageId, documentIndex: 0 }, 'other'))).status, 404)
    assert.equal((await exportPdf(request({ messageId }))).status, 400)
    assert.equal((await exportPdf(request({ messageId, documentIndex: 2 }))).status, 400)
    const response = await exportPdf(request({ messageId, documentIndex: 0 }))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/pdf')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(response.headers.get('content-disposition') ?? '', /attachment/)
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
    assert.deepEqual(f.calls, [])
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
    const body = f.calls[1].body as { requests: { insertText?: { text: string }, createParagraphBullets?: unknown }[] }
    assert.equal(body.requests[0].insertText?.text, 'Resume\nExperience\n')
    assert.ok(body.requests.some((request) => request.createParagraphBullets))
  })
})

test('Docs exports only the selected document in a structured assistant message', async () => {
  await fixture(async (f) => {
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({
      id: assistant,
      conversationId: first,
      role: 'assistant',
      content: serializeAssistantResponse([
        { type: 'CV', content: [
          { type: 'header', content: '# CV name' },
          { type: 'summary', content: '## Summary\nCV content' }
        ] },
        { type: 'CoverLetter', content: '# Letter\nLetter content' }
      ]),
      createdAt: '1'
    })
    const send = (body: Record<string, unknown>, extra = {}) => f.request('/api/docs/export', { method: 'POST', body, ...extra })
    assert.equal((await exportDocs(send({ messageId: assistant }))).status, 400)
    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: 2 }))).status, 400)
    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: -1 }))).status, 400)
    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: 0.5 }))).status, 400)
    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: 0 }, { user: 'other' }))).status, 404)
    assert.equal(f.calls.length, 0)

    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: 0 }))).status, 200)
    assert.deepEqual(f.calls[0].body, { title: 'CVai — CV' })
    const cv = f.calls.at(-1)?.body as { requests: { insertText?: { text: string } }[] }
    assert.equal(cv.requests[0].insertText?.text, 'CV name\nSummary\nCV content\n')

    assert.equal((await exportDocs(send({ messageId: assistant, documentIndex: 1 }))).status, 200)
    assert.deepEqual(f.calls[2].body, { title: 'CVai — Cover letter' })
    const letter = f.calls.at(-1)?.body as { requests: { insertText?: { text: string } }[] }
    assert.equal(letter.requests[0].insertText?.text, 'Letter\nLetter content\n')

    const singleDocument = 'd55970b9-d47c-43c6-b39f-000000000003'
    f.messages.push({
      id: singleDocument,
      conversationId: first,
      role: 'assistant',
      content: serializeAssistantResponse([{ type: 'Other', content: 'Standalone document' }]),
      createdAt: '2'
    })
    assert.equal((await exportDocs(send({ messageId: singleDocument }))).status, 200)
    assert.deepEqual(f.calls[4].body, { title: 'CVai — Document' })
    const standalone = f.calls.at(-1)?.body as { requests: { insertText?: { text: string } }[] }
    assert.equal(standalone.requests[0].insertText?.text, 'Standalone document\n')
  })
})

test('Docs rejects content it cannot format before creating a document', async (t) => {
  await fixture(async (f) => {
    t.mock.method(console, 'error', () => {})
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: 'Name \ue000', createdAt: '1' })

    const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
    assert.equal(response.status, 422)
    assert.equal(f.calls.length, 0)
  })
})

test('Docs exports only an owned file selected through its repository', async () => {
  await fixture(async (f) => {
    const fileId = 'd55970b9-d47c-43c6-b39f-000000000003'
    const markdownPath = `${owner}/${fileId}.md`
    f.listedFiles.push({
      id: fileId, user_id: owner, originalName: 'CV draft.md', kind: 'draft',
      createdAt: '2026-06-01T00:00:00.000000Z', markdownPath, source_path: null
    })
    await mkdir(path.join(f.root, 'data', owner), { recursive: true })
    await writeFile(path.join(f.root, 'data', owner, `${fileId}.md`), '# File draft')

    const send = (user: 'owner' | 'other') => f.request('/api/docs/export', {
      method: 'POST', user, body: { fileId }
    })
    assert.equal((await exportDocs(send('other'))).status, 404)
    const response = await exportDocs(send('owner'))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      documentUrl: 'https://docs.google.com/document/d/fake-document/edit'
    })
  })
})

test('Docs export safely reports a missing draft path without contacting Google', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    const fileId = 'd55970b9-d47c-43c6-b39f-000000000003'
    f.listedFiles.push({
      id: fileId, user_id: owner, originalName: 'private-draft.md', kind: 'draft',
      createdAt: '2026-06-01T00:00:00.000000Z', markdownPath: '', source_path: null
    })

    const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { fileId } }))
    assert.equal(response.status, 422)
    assert.deepEqual(await response.json(), { error: 'The saved draft could not be found.' })
    assert.deepEqual(logs, ['Google Docs export failed (draft_path_missing)'])
    assert.deepEqual(f.calls, [])
  })
})

test('Docs export warns about a possible empty document when Google omits its ID', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })
    let responseBody = () => Response.json({ error: 'synthetic secret' })
    globalThis.fetch = async (input, init) => {
      const response = await f.fetch(input, init)
      return String(input) === 'https://docs.googleapis.com/v1/documents'
        ? responseBody()
        : response
    }

    for (const body of [
      () => Response.json({ error: 'synthetic secret' }),
      () => Response.json({ documentId: 123 }),
      () => new Response('synthetic secret')
    ]) {
      responseBody = body
      logs.length = 0
      f.calls.length = 0
      const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
      assert.equal(response.status, 502)
      assert.deepEqual(await response.json(), {
        error: 'The document may have been created, but the export could not be completed. Check Google Drive before trying again.'
      })
      assert.deepEqual(logs, ['Google Docs create failed (document_id_missing)'])
      assert.equal(f.calls.length, 1)
    }
  })
})

test('Docs export distinguishes invalid grant from refresh network failures without leaking details', async (t) => {
  await fixture(async (f) => {
    const logs: unknown[][] = []
    t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args) })
    let failure: unknown
    t.mock.method(OAuth2Client.prototype, 'getAccessToken', async () => { throw failure })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })

    for (const [error, status, message, category] of [
      [Object.assign(new Error('synthetic secret'), { response: { data: { error: 'invalid_grant', error_description: 'synthetic secret' } } }), 401, 'Google Docs authorization expired. Reconnect in Settings.', 'authorization'],
      [new TypeError('synthetic secret network failure'), 503, 'Google Docs is temporarily unavailable. Please try again later.', 'unavailable'],
      [new Error('invalid_grant synthetic secret'), 503, 'Google Docs is temporarily unavailable. Please try again later.', 'unavailable']
    ] as const) {
      failure = error
      logs.length = 0
      const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
      assert.equal(response.status, status)
      assert.deepEqual(await response.json(), { error: message })
      assert.deepEqual(logs, [[`Google Docs token refresh failed (${category})`]])
      assert.deepEqual(f.calls, [])
    }
  })
})

test('Docs export asks to reconnect when an expired token has no refresh token', async (t) => {
  await fixture(async (f) => {
    const logs: unknown[][] = []
    t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args) })
    f.setGoogleTokens({ access_token: 'expired', expiry_date: 1 })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })

    const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Google Docs authorization expired. Reconnect in Settings.' })
    assert.deepEqual(logs, [['Google Docs token refresh failed (authorization)']])
    assert.deepEqual(f.calls, [])
  })
})

test('Docs export warns about an existing document after an update network failure', async (t) => {
  await fixture(async (f) => {
    const logs: unknown[][] = []
    t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args) })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })
    globalThis.fetch = async (input, init) => {
      const response = await f.fetch(input, init)
      if (String(input).endsWith(':batchUpdate')) {
        const error = new TypeError('synthetic private network detail')
        error.name = 'synthetic secret'
        throw error
      }
      return response
    }

    const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
    assert.equal(response.status, 502)
    assert.deepEqual(await response.json(), {
      error: 'The document was created, but the export could not be confirmed. Check Google Drive before trying again.'
    })
    assert.deepEqual(logs, [['Google Docs export failed after document creation (update_or_token_storage)']])
    assert.equal(f.calls.length, 2)
    assert.match(f.calls[1].url, /:batchUpdate$/)
  })
})

test('Docs export warns about an existing document when saving refreshed tokens fails', async (t) => {
  await fixture(async (f) => {
    const logs: unknown[][] = []
    t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args) })
    f.setGoogleTokens({ access_token: 'fake-access-token', refresh_token: 'fake-refresh-token', expiry_date: Date.now() + 3600000 })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })
    Object.defineProperty(getPool(), 'query', {
      configurable: true,
      value: async (sql: string, params: unknown[]) => {
        if (sql.startsWith('UPDATE google_docs_connections')) throw new Error('synthetic private database detail')
        return f.query(sql, params)
      }
    })

    const response = await exportDocs(f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } }))
    assert.equal(response.status, 502)
    assert.deepEqual(await response.json(), {
      error: 'The document was created, but the export could not be confirmed. Check Google Drive before trying again.'
    })
    assert.deepEqual(logs, [['Google Docs export failed after document creation (update_or_token_storage)']])
    assert.equal(f.calls.length, 2)
    assert.match(f.calls[1].url, /:batchUpdate$/)
  })
})

test('Docs export distinguishes Google API failures without exposing provider details', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    const assistant = 'd55970b9-d47c-43c6-b39f-000000000001'
    f.messages.push({ id: assistant, conversationId: first, role: 'assistant', content: '# Resume', createdAt: '1' })
    const send = () => f.request('/api/docs/export', { method: 'POST', body: { messageId: assistant } })

    for (const [status, body, expectedStatus, expectedMessage, category] of [
      [403, { error: { details: [{ reason: 'SERVICE_DISABLED' }], message: 'synthetic secret' } }, 403, /currently unavailable.*draft is still in CVai/, 'service_disabled'],
      [403, { error: { errors: [{ reason: 'insufficientPermissions' }], message: 'synthetic secret' } }, 403, /lacks document access/, 'insufficient_scope'],
      [403, { error: { details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }, 403, /lacks document access/, 'insufficient_scope'],
      [403, { error: { details: [{ reason: 'RATE_LIMIT_EXCEEDED' }] } }, 429, /usage limit/, 'quota'],
      [429, { error: { details: [{ reason: 'RATE_LIMIT_EXCEEDED' }], message: 'synthetic secret' } }, 429, /usage limit/, 'quota'],
      [401, { error: { message: 'synthetic secret' } }, 401, /authorization expired.*Reconnect in Settings/, 'authorization'],
      [403, { error: { details: [{ reason: 'unrecognized' }], message: 'synthetic secret' } }, 403, /could not complete the export/, 'unknown'],
      [403, null, 403, /could not complete the export/, 'unknown']
    ] as const) {
      logs.length = 0
      f.setGoogleCreateStatus(status)
      f.setGoogleErrorBody(body)
      const response = await exportDocs(send())
      assert.equal(response.status, expectedStatus)
      const text = JSON.stringify(await response.json())
      assert.match(text, expectedMessage)
      assert.doesNotMatch(text, /synthetic secret|Google Cloud|\bAPI\b|quota|server logs/i)
      assert.doesNotMatch(logs.join('\n'), /synthetic secret/)
      assert.match(logs.join('\n'), new RegExp(`HTTP ${status}, ${category}`))
    }

    f.setGoogleCreateStatus(0)
    f.setGoogleUpdateStatus(403)
    f.setGoogleErrorBody({ error: { details: [{ reason: 'unrecognized' }], message: 'synthetic secret' } })
    logs.length = 0
    const unknownUpdate = await exportDocs(send())
    assert.equal(unknownUpdate.status, 403)
    assert.match((await unknownUpdate.json()).error, /created a document but could not add its content.*could not complete the export.*Check Google Drive before trying again/)
    assert.doesNotMatch(logs.join('\n'), /synthetic secret/)
    assert.match(logs.join('\n'), /HTTP 403, unknown/)

    logs.length = 0
    f.setGoogleUpdateStatus(401)
    const expired = await exportDocs(send())
    assert.equal(expired.status, 401)
    assert.match((await expired.json()).error, /created a document.*authorization expired.*Reconnect in Settings.*Check Google Drive before trying again/)
    assert.doesNotMatch(logs.join('\n'), /synthetic secret/)
    assert.match(logs.join('\n'), /HTTP 401, authorization/)
  })
})

test('Gemini HTTP errors retain the prompt and report safe diagnostic categories', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    for (const [status, hint, category] of [
      [400, /shortening or rephrasing/, 'rejected'],
      [401, /cannot be accessed/, 'authorization'],
      [403, /cannot be accessed/, 'permission'],
      [404, /currently unavailable/, 'not_found'],
      [429, /usage limit/, 'quota']
    ] as const) {
      f.setGeminiStatus(status)
      const response = await chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } }))
      assert.equal(response.status, 502)
      const { error } = await response.json()
      assert.match(error, hint)
      assert.match(error, /message was saved/)
      assert.doesNotMatch(error, /synthetic secret|credentials|model|endpoint|quota/i)
      assert.equal(f.messages.at(-1)?.content, 'Improve my CV')
      assert.equal(f.messages.at(-1)?.role, 'user')
      assert.ok(logs.some((entry) => entry.includes(`HTTP ${status}, ${category}`)))
    }
    assert.doesNotMatch(logs.join('\n'), /synthetic secret|Improve my CV/)
  })
})

test('unconfigured providers report a plain message and log only the category', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    const send = () => chat(f.request('/api/chat', { method: 'POST', body: { conversationId: first, message: 'Improve my CV' } }))

    delete process.env.GEMINI_API_KEY
    const generation = await send()
    assert.equal(generation.status, 503)
    assert.deepEqual(await generation.json(), { error: 'CV generation is currently unavailable. Please try again later.' })
    assert.deepEqual(logs, ['Gemini request unavailable (not_configured)'])

    logs.length = 0
    delete process.env.TYPESAFE_API_KEY
    const relevance = await send()
    assert.equal(relevance.status, 503)
    assert.deepEqual(await relevance.json(), { error: 'CV assistance is currently unavailable. Please try again later.' })
    assert.deepEqual(logs, ['CV relevance check failed (not_configured)'])
    assert.deepEqual(f.messages, [])
  })
})

test('a missing file converter reports a useful alternative and logs its category', async (t) => {
  await fixture(async (f) => {
    const logs: string[] = []
    t.mock.method(console, 'error', (message: string) => { logs.push(message) })
    const previousPath = process.env.PATH
    // The empty fixture directory guarantees that the converter cannot be found.
    process.env.PATH = f.root
    try {
      const form = new FormData()
      form.set('file', new File(['synthetic document'], 'private-resume.pdf'))
      const response = await upload(f.request('/api/files', { method: 'POST', body: form }))
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), {
        error: 'This file cannot be converted right now. Upload it as a TXT or Markdown file, or try again later.'
      })
      assert.deepEqual(logs, ['File conversion failed (ENOENT, converter_unavailable)'])
      assert.deepEqual(f.files, [])
    } finally {
      if (previousPath === undefined) delete process.env.PATH
      else process.env.PATH = previousPath
    }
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
