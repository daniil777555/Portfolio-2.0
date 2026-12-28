import { NextRequest, NextResponse } from 'next/server'
import { getPool } from '@/lib/db'
import { userIdFromRequest } from '@/lib/auth'
import { apiError } from '@/lib/api'

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return NextResponse.json({ user: null })
    const result = await getPool().query<{ email: string, display_name: string }>(
      'SELECT email, display_name FROM users WHERE id = $1',
      [userId]
    )
    const user = result.rows[0]
    if (!user) return NextResponse.json({ user: null })
    return NextResponse.json({ user: { email: user.email, name: user.display_name } })
  } catch (error) {
    return apiError(error, 'Session lookup')
  }
}
