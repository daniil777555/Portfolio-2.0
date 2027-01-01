import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { DataSource } from 'typeorm'
import { ConversationEntity } from '../lib/entities/conversation'
import { GoogleDocsConnectionEntity } from '../lib/entities/google-docs-connection'
import { UserFileEntity } from '../lib/entities/user-file'
import { UserEntity } from '../lib/entities/user'
import { getOrmDataSource } from '../lib/orm'

const dataSourceKey = Symbol.for('cvai.typeorm.dataSource')
const connectionString = 'postgresql://unused.invalid/fixture'

async function buildMetadata(dataSource: DataSource) {
  await Reflect.apply(Reflect.get(dataSource, 'buildMetadatas'), dataSource, [])
  Object.defineProperty(dataSource, 'isInitialized', { configurable: true, value: true })
}

async function useStaleDevelopmentDataSource(t: TestContext) {
  const previousNodeEnv = process.env.NODE_ENV
  const previousDatabaseUrl = process.env.DATABASE_URL
  const previousCache = Reflect.get(globalThis, dataSourceKey)

  t.after(() => {
    if (previousCache === undefined) Reflect.deleteProperty(globalThis, dataSourceKey)
    else Reflect.set(globalThis, dataSourceKey, previousCache)
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV')
    else Object.assign(process.env, { NODE_ENV: previousNodeEnv })
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = previousDatabaseUrl
  })

  Object.assign(process.env, { NODE_ENV: 'development', DATABASE_URL: connectionString })

  const stale = new DataSource({ type: 'postgres', url: connectionString, entities: [ConversationEntity] })
  await buildMetadata(stale)
  assert.equal(stale.hasMetadata(UserEntity), false)
  Reflect.set(globalThis, dataSourceKey, Promise.resolve(stale))

  return stale
}

test('development refreshes outdated cached metadata once for concurrent requests', async (t) => {
  const stale = await useStaleDevelopmentDataSource(t)

  let destroyed = 0
  let initialized = 0
  t.mock.method(DataSource.prototype, 'destroy', async function (this: DataSource) {
    destroyed += 1
    Object.defineProperty(this, 'isInitialized', { configurable: true, value: false })
  })
  t.mock.method(DataSource.prototype, 'initialize', async function (this: DataSource) {
    initialized += 1
    await buildMetadata(this)
    return this
  })

  const [first, second] = await Promise.all([getOrmDataSource(), getOrmDataSource()])
  const third = await getOrmDataSource()

  assert.notStrictEqual(first, stale)
  assert.strictEqual(first, second)
  assert.strictEqual(first, third)
  assert.equal(destroyed, 1)
  assert.equal(initialized, 1)
  for (const entity of [ConversationEntity, UserEntity, UserFileEntity, GoogleDocsConnectionEntity]) {
    assert.equal(first.hasMetadata(entity), true)
  }
})

test('a failed pool close leaves the cached source available for retry', async (t) => {
  const stale = await useStaleDevelopmentDataSource(t)
  let attempts = 0

  t.mock.method(DataSource.prototype, 'destroy', async function (this: DataSource) {
    attempts += 1
    if (attempts === 1) throw new Error('Pool close failed')
    Object.defineProperty(this, 'isInitialized', { configurable: true, value: false })
  })
  t.mock.method(DataSource.prototype, 'initialize', async function (this: DataSource) {
    await buildMetadata(this)
    return this
  })

  await assert.rejects(getOrmDataSource(), /Pool close failed/)
  const replacement = await getOrmDataSource()

  assert.notStrictEqual(replacement, stale)
  assert.equal(replacement.hasMetadata(UserEntity), true)
  assert.equal(attempts, 2)
})
