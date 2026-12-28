import { NextRequest, NextResponse } from 'next/server'
import { apiError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool } from '@/lib/db'

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const result = await getPool().query<{ docs_connected: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM google_docs_connections WHERE user_id = $1
       ) AS docs_connected`,
      [userId]
    )
    return NextResponse.json({
      docsConnected: Boolean(result.rows[0]?.docs_connected),
      jevConfigured: Boolean(process.env.TYPESAFE_API_KEY)
    })
  } catch (error) {
    return apiError(error, 'Settings lookup')
  }
}
