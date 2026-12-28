import { lstat, rm } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { lockUser } from '@/lib/db'
import { storedFilePath } from '@/lib/files'

async function removeUserDirectory(directory: string): Promise<void> {
  try {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid account data directory')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  await rm(directory, { recursive: true, force: true })
}

// Called inside a transaction. The user row remains available for a retry if
// filesystem cleanup fails, even if some files were already removed.
export async function deleteAccountData(
  client: PoolClient,
  userId: string,
  removeDirectory: (path: string) => Promise<void> = removeUserDirectory
): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error('Invalid account identifier')
  }
  if (!await lockUser(client, userId)) return false
  await removeDirectory(storedFilePath(userId))
  await client.query('DELETE FROM users WHERE id = $1', [userId])
  return true
}
