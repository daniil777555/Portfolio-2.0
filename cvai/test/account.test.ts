import assert from 'node:assert/strict'
import test from 'node:test'
import { access, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PoolClient } from 'pg'
import { NextRequest } from 'next/server'
import { DataSource, type FindOptionsWhere, type Repository } from 'typeorm'
import { DELETE } from '../app/api/account/route'
import { GET as session } from '../app/api/auth/session/route'
import { GET as chatGet, POST as chatPost } from '../app/api/chat/route'
import { GET as filesGet, POST as filesPost } from '../app/api/files/route'
import { GET as fileGet } from '../app/api/files/[id]/route'
import { POST as instructions } from '../app/api/instructions/route'
import { GET as settings } from '../app/api/settings/route'
import { POST as docsExport } from '../app/api/docs/export/route'
import { GET as docsConnect } from '../app/api/docs/google/route'
import { GET as docsCallback } from '../app/api/docs/google/callback/route'
import { getPool } from '../lib/db'
import { deleteAccountData } from '../lib/delete-account'
import { UserEntity, type UserRecord } from '../lib/entities/user'
import { createSessionToken } from '../lib/security'

const userId = 'e55970b9-d47c-43c6-b39f-b82d91586865'
const testSecret = 'test-only-account-deletion-secret-12345'

let findUserExists: (id: string) => Promise<boolean> = async () => {
  throw new Error('TypeORM account fixture is not configured')
}

Object.defineProperty(DataSource.prototype, 'initialize', {
  configurable: true,
  value: async function (this: DataSource) {
    return this
  }
})
Object.defineProperty(DataSource.prototype, 'getRepository', {
  configurable: true,
  value: function (target: unknown) {
    assert.strictEqual(target, UserEntity)
    return {
      existsBy: (where: FindOptionsWhere<UserRecord>) => findUserExists(String(where.id))
    } as unknown as Repository<UserRecord>
  }
})

function fakeClient(exists = true) {
  const queries: string[] = []
  const client = {
    async query(sql: string) {
      queries.push(sql)
      return { rowCount: sql.startsWith('SELECT') ? Number(exists) : 1 }
    }
  } as unknown as PoolClient
  return { client, queries }
}

test('deletion locks the user, removes the user directory, then deletes the row', async () => {
  const { client, queries } = fakeClient()
  const operations: string[] = []
  assert.equal(await deleteAccountData(client, userId, async (directory) => {
    assert.deepEqual(queries, ['SELECT id FROM users WHERE id = $1 FOR UPDATE'])
    assert.match(directory, new RegExp(`[/\\\\]data[/\\\\]${userId}$`))
    operations.push('remove')
  }), true)
  assert.deepEqual(operations, ['remove'])
  assert.deepEqual(queries, [
    'SELECT id FROM users WHERE id = $1 FOR UPDATE',
    'DELETE FROM users WHERE id = $1'
  ])
})

test('failed filesystem deletion does not delete the row and can be retried', async () => {
  const { client, queries } = fakeClient()
  await assert.rejects(deleteAccountData(client, userId, async () => {
    throw new Error('fixture failure')
  }), /fixture failure/)
  assert.equal(queries.length, 1)
  assert.equal(await deleteAccountData(client, userId, async () => {}), true)
  assert.equal(queries.at(-1), 'DELETE FROM users WHERE id = $1')
})

test('missing and invalid accounts cannot trigger filesystem deletion', async () => {
  const { client, queries } = fakeClient(false)
  let removed = false
  const remove = async () => { removed = true }
  assert.equal(await deleteAccountData(client, userId, remove), false)
  await assert.rejects(deleteAccountData(client, '../outside', remove), /Invalid account/)
  assert.equal(removed, false)
  assert.equal(queries.length, 1)
})

test('a symlinked account directory is rejected without touching its target', async () => {
  const previousDirectory = process.cwd()
  const fixture = await mkdtemp(path.join(previousDirectory, '.account-test-'))
  try {
    process.chdir(fixture)
    const target = path.join(fixture, 'outside')
    await mkdir(path.join(fixture, 'data'), { recursive: true })
    await mkdir(target)
    await writeFile(path.join(target, 'keep.md'), 'fixture')
    await symlink(target, path.join(fixture, 'data', userId), 'dir')

    const { client, queries } = fakeClient()
    await assert.rejects(deleteAccountData(client, userId), /Invalid account data directory/)
    assert.deepEqual(queries, ['SELECT id FROM users WHERE id = $1 FOR UPDATE'])
    assert.equal(await readFile(path.join(target, 'keep.md'), 'utf8'), 'fixture')
  } finally {
    process.chdir(previousDirectory)
    await rm(fixture, { recursive: true, force: true })
  }
})

test('account endpoint rejects cross-origin and unauthenticated requests', async () => {
  const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:3000').origin
  const crossOrigin = await DELETE(new NextRequest(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin: 'https://attacker.invalid' }
  }))
  assert.equal(crossOrigin.status, 403)
  const missingOrigin = await DELETE(new NextRequest(`${origin}/api/account`, { method: 'DELETE' }))
  assert.equal(missingOrigin.status, 403)
  const unauthenticated = await DELETE(new NextRequest(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin }
  }))
  assert.equal(unauthenticated.status, 401)
})

test('all authenticated handlers report database errors through apiError', async (t) => {
  const oldDatabaseUrl = process.env.DATABASE_URL
  const oldJwtSecret = process.env.JWT_SECRET
  const oldOrigin = process.env.APP_ORIGIN
  process.env.DATABASE_URL = 'postgresql://unused.invalid/fixture'
  process.env.JWT_SECRET = testSecret
  process.env.APP_ORIGIN = 'http://localhost:3000'
  const pool = getPool()
  const log = t.mock.method(console, 'error', () => {})
  findUserExists = async () => {
    throw Object.assign(new Error('private database details'), { code: 'ENOENT' })
  }
  Object.defineProperty(pool, 'query', {
    configurable: true,
    value: async () => { throw Object.assign(new Error('private database details'), { code: 'ENOENT' }) }
  })
  try {
    const token = await createSessionToken(userId)
    const request = (method: string) => new NextRequest('http://localhost:3000/api/account?code=x&state=y', {
      method,
      headers: { origin: 'http://localhost:3000', cookie: `cvai_session=${token}; cvai_docs_nonce=nonce` }
    })
    const handlers = [
      () => DELETE(request('DELETE')),
      () => session(request('GET')),
      () => chatGet(request('GET')),
      () => chatPost(request('POST')),
      () => filesGet(request('GET')),
      () => filesPost(request('POST')),
      () => fileGet(request('GET'), { params: Promise.resolve({ id: userId }) }),
      () => instructions(request('POST')),
      () => settings(request('GET')),
      () => docsExport(request('POST')),
      () => docsConnect(request('GET')),
      () => docsCallback(request('GET'))
    ]
    for (const handle of handlers) {
      const response = await handle()
      assert.equal(response.status, 500)
      assert.deepEqual(await response.json(), { error: 'The request could not be completed.' })
    }
    assert.equal(log.mock.callCount(), handlers.length)
    for (const call of log.mock.calls) {
      assert.match(String(call.arguments[0]), /failed \(Error\)$/)
      assert.doesNotMatch(String(call.arguments[0]), /private database details/)
    }
  } finally {
    Reflect.deleteProperty(pool, 'query')
    findUserExists = async () => {
      throw new Error('TypeORM account fixture is not configured')
    }
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = oldDatabaseUrl
    if (oldJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldJwtSecret
    if (oldOrigin === undefined) delete process.env.APP_ORIGIN
    else process.env.APP_ORIGIN = oldOrigin
  }
})

test('commit failure leaves removed fixture files gone, rolls back and permits retry', async () => {
  const previousDirectory = process.cwd()
  const fixture = await mkdtemp(path.join(previousDirectory, '.account-test-'))
  const oldDatabaseUrl = process.env.DATABASE_URL
  const oldJwtSecret = process.env.JWT_SECRET
  const oldOrigin = process.env.APP_ORIGIN
  let pool: ReturnType<typeof getPool> | undefined
  try {
    process.chdir(fixture)
    process.env.DATABASE_URL = 'postgresql://unused.invalid/fixture'
    process.env.JWT_SECRET = testSecret
    process.env.APP_ORIGIN = 'http://localhost:3000'
    await mkdir(path.join(fixture, 'data', 'other'), { recursive: true })
    await writeFile(path.join(fixture, 'data', userId), 'not a directory')
    await writeFile(path.join(fixture, 'data', 'other', 'file.md'), 'keep')

    let exists = true
    let pendingDelete = false
    let failCommit = true
    const queries: string[] = []
    const client = {
      async query(sql: string) {
        queries.push(sql)
        if (sql.startsWith('SELECT')) return { rowCount: Number(exists) }
        if (sql.startsWith('DELETE')) pendingDelete = true
        if (sql === 'COMMIT' && failCommit) throw new Error('fixture commit failed')
        if (sql === 'COMMIT' && pendingDelete) exists = false
        if (sql === 'ROLLBACK') pendingDelete = false
        return { rowCount: 1 }
      },
      release() {}
    }
    pool = getPool()
    findUserExists = async (id) => id === userId && exists
    Object.defineProperty(pool, 'query', {
      configurable: true,
      value: async () => ({ rowCount: Number(exists) })
    })
    Object.defineProperty(pool, 'connect', { configurable: true, value: async () => client })

    const token = await createSessionToken(userId)
    const request = () => new NextRequest('http://localhost:3000/api/account', {
      method: 'DELETE',
      headers: { origin: 'http://localhost:3000', cookie: `cvai_session=${token}` }
    })
    const failed = await DELETE(request())
    assert.equal(failed.status, 500)
    assert.deepEqual(await failed.json(), { error: 'The request could not be completed.' })
    assert.equal(failed.headers.get('set-cookie'), null)
    assert.equal(exists, true)
    await unlink(path.join(fixture, 'data', userId))
    await mkdir(path.join(fixture, 'data', userId))
    await writeFile(path.join(fixture, 'data', userId, 'file.md'), 'fixture')

    const commitFailed = await DELETE(request())
    assert.equal(commitFailed.status, 500)
    assert.deepEqual(await commitFailed.json(), { error: 'The request could not be completed.' })
    assert.equal(commitFailed.headers.get('set-cookie'), null)
    assert.deepEqual(queries.slice(-2), ['COMMIT', 'ROLLBACK'])
    assert.equal(exists, true)
    await assert.rejects(access(path.join(fixture, 'data', userId)))
    assert.equal(await readFile(path.join(fixture, 'data', 'other', 'file.md'), 'utf8'), 'keep')

    failCommit = false
    const response = await DELETE(request())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const clearedCookies = response.cookies.getAll().filter((cookie) =>
      ['cvai_session', 'cvai_docs_nonce', 'cvai_google_nonce'].includes(cookie.name)
    )
    assert.deepEqual(clearedCookies.map(({ name, value, maxAge }) => ({ name, value, maxAge })), [
      { name: 'cvai_session', value: '', maxAge: 0 },
      { name: 'cvai_docs_nonce', value: '', maxAge: 0 },
      { name: 'cvai_google_nonce', value: '', maxAge: 0 }
    ])
    const retry = await DELETE(request())
    assert.equal(retry.status, 401)
    assert.deepEqual(await retry.json(), { error: 'Sign in to continue.' })
  } finally {
    if (pool) {
      Reflect.deleteProperty(pool, 'query')
      Reflect.deleteProperty(pool, 'connect')
    }
    findUserExists = async () => {
      throw new Error('TypeORM account fixture is not configured')
    }
    process.chdir(previousDirectory)
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = oldDatabaseUrl
    if (oldJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldJwtSecret
    if (oldOrigin === undefined) delete process.env.APP_ORIGIN
    else process.env.APP_ORIGIN = oldOrigin
    await rm(fixture, { recursive: true, force: true })
  }
})
