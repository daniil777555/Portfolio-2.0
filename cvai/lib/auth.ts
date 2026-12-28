import type { NextRequest } from 'next/server'
import { getPool } from '@/lib/db'
import { readSessionToken } from '@/lib/security'

export const SESSION_COOKIE = 'cvai_session'
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7

export async function userIdFromRequest(request: NextRequest): Promise<string | null> {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) return null
  const userId = await readSessionToken(token)
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return null
  const result = await getPool().query('SELECT 1 FROM users WHERE id = $1', [userId])
  return result.rowCount ? userId : null
}

export function secureCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge
  }
}
