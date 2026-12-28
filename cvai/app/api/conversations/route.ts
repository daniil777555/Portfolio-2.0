import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, requireSameOrigin, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool, inTransaction, lockUser } from '@/lib/db'

const createSchema = z.object({ title: z.string().trim().min(1).max(200) })

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const result = await getPool().query(
      `SELECT id, title, updated_at AS "updatedAt" FROM conversations
       WHERE user_id = $1 ORDER BY updated_at DESC, id DESC`,
      [userId]
    )
    return noStore(NextResponse.json({ conversations: result.rows }))
  } catch (error) {
    return noStore(apiError(error, 'Conversation list'))
  }
}

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request)
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const body: unknown = await request.json().catch(() => null)
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) throw new HttpError('Enter a title of up to 200 characters.', 400)
    const conversation = await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const result = await client.query(
        `INSERT INTO conversations (user_id, title) VALUES ($1, $2)
         RETURNING id, title, updated_at AS "updatedAt"`,
        [userId, parsed.data.title]
      )
      return result.rows[0]
    })
    return noStore(NextResponse.json({ conversation }, { status: 201 }))
  } catch (error) {
    return noStore(apiError(error, 'Conversation creation'))
  }
}
