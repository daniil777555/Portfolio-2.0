import assert from 'node:assert/strict'
import test from 'node:test'
import { access, mkdir, mkdtemp, readFile, readdir, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { DataSource, type FindOptionsWhere, type Repository } from 'typeorm'
import { DELETE, PATCH } from '../app/api/files/[id]/route'
import { GET as originalGET } from '../app/api/files/[id]/original/route'
import { getPool } from '../lib/db'
import { UserEntity, type UserRecord } from '../lib/entities/user'
import { createSessionToken } from '../lib/security'

const userId = 'e55970b9-d47c-43c6-b39f-b82d91586865'
const otherUserId = 'f55970b9-d47c-43c6-b39f-b82d91586865'
const fileId = 'a55970b9-d47c-43c6-b39f-b82d91586865'
const origin = 'http://localhost:3000'
const original = 'synthetic original upload\n'
const initialMarkdown = '# Old markdown\n'

type Options = { source?: boolean, originalName?: string, sourcePath?: string }

Object.defineProperty(DataSource.prototype, 'initialize', {
  configurable: true,
  value: async function () {
    return this
  }
})
Object.defineProperty(DataSource.prototype, 'getRepository', {
  configurable: true,
  value: function (target: unknown) {
    assert.strictEqual(target, UserEntity)
    return {
      existsBy: async (where: FindOptionsWhere<UserRecord>) =>
        where.id === userId || where.id === otherUserId
    } as unknown as Repository<UserRecord>
  }
})

async function withFixture(run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>, options: Options = {}) {
  const cwd = process.cwd()
  const oldEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_SECRET: process.env.JWT_SECRET,
    APP_ORIGIN: process.env.APP_ORIGIN
  }
  const root = await mkdtemp(path.join(os.tmpdir(), 'cvai-file-mutations-'))
  let pool: ReturnType<typeof getPool> | undefined
  let queryDescriptor: PropertyDescriptor | undefined
  let connectDescriptor: PropertyDescriptor | undefined
  try {
    process.chdir(root)
    process.env.DATABASE_URL = 'postgresql://unused.invalid/fixture'
    process.env.JWT_SECRET = 'test-only-file-mutations-secret-123456'
    process.env.APP_ORIGIN = origin
    pool = getPool()
    queryDescriptor = Object.getOwnPropertyDescriptor(pool, 'query')
    connectDescriptor = Object.getOwnPropertyDescriptor(pool, 'connect')
    const fixture = await createFixture(root, options)
    Object.defineProperty(pool, 'query', { configurable: true, value: fixture.query })
    Object.defineProperty(pool, 'connect', { configurable: true, value: async () => fixture.client })
    await run(fixture)
  } finally {
    if (pool) {
      if (queryDescriptor) Object.defineProperty(pool, 'query', queryDescriptor)
      else Reflect.deleteProperty(pool, 'query')
      if (connectDescriptor) Object.defineProperty(pool, 'connect', connectDescriptor)
      else Reflect.deleteProperty(pool, 'connect')
    }
    process.chdir(cwd)
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  }
}

async function createFixture(root: string, { source = true, originalName = 'resume.txt', sourcePath }: Options) {
  const directory = path.join(root, 'data', userId)
  const markdown = path.join(directory, `${fileId}.md`)
  const uploaded = path.join(directory, `${fileId}.source${path.extname(originalName)}`)
  await mkdir(directory, { recursive: true })
  await writeFile(markdown, initialMarkdown)
  if (source) await writeFile(uploaded, original)
  const sentinel = path.join(root, 'data', 'sentinel.txt')
  await writeFile(sentinel, 'untouched')

  const row = {
    id: fileId,
    user_id: userId,
    original_name: originalName,
    markdown_path: path.join(userId, `${fileId}.md`),
    source_path: source ? (sourcePath ?? path.relative(path.join(root, 'data'), uploaded)) : null
  }
  let exists = true
  let pendingDelete = false
  const queries: { sql: string, params?: unknown[] }[] = []
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    assert.equal(sql, 'SELECT 1 FROM users WHERE id = $1')
    return { rowCount: Number(params?.[0] === userId || params?.[0] === otherUserId) }
  }
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql === 'BEGIN') return { rowCount: null }
      if (sql === 'COMMIT') {
        if (pendingDelete) exists = false
        pendingDelete = false
        return { rowCount: null }
      }
      if (sql === 'ROLLBACK') {
        pendingDelete = false
        return { rowCount: null }
      }
      if (sql === 'SELECT id FROM users WHERE id = $1 FOR UPDATE') {
        return { rowCount: Number(params?.[0] === userId || params?.[0] === otherUserId) }
      }
      if ([
        'SELECT markdown_path, source_path FROM user_files WHERE id = $1 AND user_id = $2',
        'SELECT markdown_path, source_path, original_name FROM user_files WHERE id = $1 AND user_id = $2',
        'SELECT original_name, markdown_path, source_path FROM user_files WHERE id = $1 AND user_id = $2'
      ].includes(sql)) {
        return { rows: exists && params?.[0] === row.id && params?.[1] === row.user_id ? [row] : [] }
      }
      if (sql === 'DELETE FROM user_files WHERE id = $1 AND user_id = $2') {
        assert.deepEqual(params, [row.id, row.user_id])
        assert.equal(exists, true)
        pendingDelete = true
        return { rowCount: 1 }
      }
      throw new Error(`Unexpected fixture query: ${sql}`)
    },
    release() {
      queries.push({ sql: 'RELEASE' })
    }
  }
  const tokens = {
    owner: await createSessionToken(userId),
    other: await createSessionToken(otherUserId)
  }
  function request(method: 'GET' | 'PATCH' | 'DELETE', settings: {
    token?: 'owner' | 'other' | 'none'
    origin?: string | null
    body?: string
  } = {}) {
    const headers = new Headers()
    if (settings.origin !== null) headers.set('origin', settings.origin ?? origin)
    if (settings.token !== 'none') headers.set('cookie', `cvai_session=${tokens[settings.token ?? 'owner']}`)
    if (settings.body !== undefined) headers.set('content-type', 'application/json')
    return new NextRequest(`${origin}/api/files/${fileId}`, { method, headers, body: settings.body })
  }
  return {
    markdown, uploaded, sentinel, directory, queries, query, client, request,
    exists: () => exists
  }
}

const context = (id = fileId) => ({ params: Promise.resolve({ id }) })
const json = (markdown: unknown) => JSON.stringify({ markdown })
const missing = async (filename: string) => assert.rejects(access(filename), { code: 'ENOENT' })

test('PATCH fully replaces markdown, including empty and long text, without changing original', async () => {
  await withFixture(async (f) => {
    for (const content of ['# Replaced\nnew text 📝\n', '', 'long text 📝\n'.repeat(10_000)]) {
      const response = await PATCH(f.request('PATCH', { body: json(content) }), context())
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { markdown: content })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(await readFile(f.markdown, 'utf8'), content)
      assert.equal(await readFile(f.uploaded, 'utf8'), original)
      assert.equal(f.exists(), true)
      assert.deepEqual((await readdir(f.directory)).sort(), [path.basename(f.markdown), path.basename(f.uploaded)].sort())
    }
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
    assert.equal(f.queries.filter(({ sql }) => sql === 'COMMIT').length, 3)
  })
})

test('non-text material is read-only and original previews use restrictive headers', async () => {
  await withFixture(async (f) => {
    const edited = await PATCH(f.request('PATCH', { body: json('replacement') }), context())
    assert.equal(edited.status, 403)
    assert.equal(await readFile(f.markdown, 'utf8'), initialMarkdown)
    const preview = await originalGET(f.request('GET'), context())
    assert.equal(preview.status, 200)
    assert.equal(await preview.text(), original)
    assert.equal(preview.headers.get('content-type'), 'text/html')
    assert.match(preview.headers.get('content-security-policy') ?? '', /sandbox;.*script-src 'none'/)
    assert.equal(preview.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(preview.headers.get('cross-origin-resource-policy'), 'same-origin')
    assert.match(preview.headers.get('content-disposition') ?? '', /^inline;/)
    assert.equal((await originalGET(f.request('GET', { token: 'other' }), context())).status, 404)
    assert.equal((await originalGET(f.request('GET', { token: 'none' }), context())).status, 401)
  }, { originalName: 'resume.html' })
})

test('original refuses mismatched paths and symlinked source files', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  await withFixture(async (f) => {
    assert.equal((await originalGET(f.request('GET'), context())).status, 500)
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
  }, { originalName: 'resume.html', sourcePath: '../sentinel.txt' })
  await withFixture(async (f) => {
    await rm(f.uploaded)
    await symlink(f.sentinel, f.uploaded)
    assert.equal((await originalGET(f.request('GET'), context())).status, 500)
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
  }, { originalName: 'resume.html' })
  assert.equal(log.mock.callCount(), 2)
})

test('DELETE removes owned markdown, original, and row', async () => {
  await withFixture(async (f) => {
    const response = await DELETE(f.request('DELETE'), context())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    await missing(f.markdown)
    await missing(f.uploaded)
    assert.equal(f.exists(), false)
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
    assert.deepEqual(f.queries.slice(-3).map(({ sql }) => sql), [
      'DELETE FROM user_files WHERE id = $1 AND user_id = $2', 'COMMIT', 'RELEASE'
    ])
    assert.equal((await DELETE(f.request('DELETE'), context())).status, 404)
  })
})

test('DELETE handles a null source path', async () => {
  await withFixture(async (f) => {
    const response = await DELETE(f.request('DELETE'), context())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    await missing(f.markdown)
    await missing(f.uploaded)
    assert.equal(f.exists(), false)
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
  }, { source: false })
})

test('PATCH and DELETE reject cross-origin, missing-origin, and unauthenticated requests', async () => {
  await withFixture(async (f) => {
    for (const method of ['PATCH', 'DELETE'] as const) {
      const handle = method === 'PATCH' ? PATCH : DELETE
      for (const rejectedOrigin of ['https://attacker.invalid', null]) {
        const response = await handle(f.request(method, { origin: rejectedOrigin, body: method === 'PATCH' ? json('bad') : undefined }), context())
        assert.equal(response.status, 403)
      }
      const response = await handle(f.request(method, { token: 'none', body: method === 'PATCH' ? json('bad') : undefined }), context())
      assert.equal(response.status, 401)
    }
    assert.equal(f.queries.length, 0)
    assert.equal(await readFile(f.markdown, 'utf8'), initialMarkdown)
    assert.equal(await readFile(f.uploaded, 'utf8'), original)
    assert.equal(f.exists(), true)
  })
})

test('PATCH and DELETE cannot mutate another user’s file or an invalid ID', async () => {
  await withFixture(async (f) => {
    for (const method of ['PATCH', 'DELETE'] as const) {
      const handle = method === 'PATCH' ? PATCH : DELETE
      const body = method === 'PATCH' ? json('bad') : undefined
      assert.equal((await handle(f.request(method, { token: 'other', body }), context())).status, 404)
      assert.equal((await handle(f.request(method, { body }), context('../invalid'))).status, 404)
    }
    assert.equal(await readFile(f.markdown, 'utf8'), initialMarkdown)
    assert.equal(await readFile(f.uploaded, 'utf8'), original)
    assert.equal(f.exists(), true)
    assert.equal(f.queries.filter(({ sql }) => sql === 'ROLLBACK').length, 2)
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('DELETE FROM user_files')), false)
  })
})

test('PATCH rejects malformed JSON, missing or non-string markdown, and invalid Unicode', async () => {
  await withFixture(async (f) => {
    for (const body of ['{', '{}', json(null), json(42), json('\ud800')]) {
      const response = await PATCH(f.request('PATCH', { body }), context())
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Could not save your changes. Please check the text and try again.' })
    }
    assert.equal(f.queries.some(({ sql }) => sql === 'BEGIN'), false)
    assert.equal(await readFile(f.markdown, 'utf8'), initialMarkdown)
    assert.equal(await readFile(f.uploaded, 'utf8'), original)
    assert.equal(f.exists(), true)
  })
})

test('DELETE rolls back after partial filesystem failure and retry removes the remaining file and row', async (t) => {
  await withFixture(async (f) => {
    await rm(f.markdown)
    await mkdir(f.markdown)
    const log = t.mock.method(console, 'error', () => {})
    const failed = await DELETE(f.request('DELETE'), context())
    assert.equal(failed.status, 500)
    assert.deepEqual(await failed.json(), { error: 'The request could not be completed.' })
    assert.equal(log.mock.callCount(), 1)
    await missing(f.uploaded)
    assert.deepEqual(await readdir(f.markdown), [])
    assert.equal(f.exists(), true)
    assert.deepEqual(f.queries.slice(-2).map(({ sql }) => sql), ['ROLLBACK', 'RELEASE'])
    assert.equal(f.queries.some(({ sql }) => sql.startsWith('DELETE FROM user_files')), false)

    await rmdir(f.markdown)
    await writeFile(f.markdown, initialMarkdown)
    const retry = await DELETE(f.request('DELETE'), context())
    assert.equal(retry.status, 200)
    assert.deepEqual(await retry.json(), { ok: true })
    await missing(f.markdown)
    await missing(f.uploaded)
    assert.equal(f.exists(), false)
    assert.equal(await readFile(f.sentinel, 'utf8'), 'untouched')
    assert.deepEqual(f.queries.slice(-3).map(({ sql }) => sql), [
      'DELETE FROM user_files WHERE id = $1 AND user_id = $2', 'COMMIT', 'RELEASE'
    ])
  })
})
