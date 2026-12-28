import { Pool, type PoolClient } from 'pg'

let pool: Pool | undefined

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured')
  }

  pool ??= new Pool({ connectionString, max: 10 })
  return pool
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
