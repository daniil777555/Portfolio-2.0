import { Pool, type PoolClient } from 'pg'

const poolKey = Symbol.for('cvai.pg.pool')
type PoolGlobal = typeof globalThis & {
  [poolKey]?: Pool
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured')
  }

  // Shared per-process budget: pg max 10 plus TypeORM max 5; global reuse prevents HMR pool growth.
  const sharedGlobal = globalThis as PoolGlobal
  sharedGlobal[poolKey] ??= new Pool({ connectionString, max: 10 })
  return sharedGlobal[poolKey]
}

export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// Hold this lock across filesystem writes as well as their database inserts.
export async function lockUser(client: PoolClient, userId: string): Promise<boolean> {
  const result = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId])
  return Boolean(result.rowCount)
}
