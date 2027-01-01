import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, requireSameOrigin, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { cursorFromRequest, encodeCursor } from '@/lib/cursor'
import { getPool, inTransaction, lockUser } from '@/lib/db'

const createSchema = z.object({ title: z.string().trim().min(1).max(200) })
const CONVERSATION_PAGE_SIZE = 30

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const cursor = cursorFromRequest(new URL(request.url), 'conversations')
    const result = await getPool().query<{
      id: string
      title: string
      cursorAt: string
    }>(
      `SELECT id, title,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
       FROM conversations
       WHERE user_id = $1
         AND ($2::timestamptz IS NULL OR (updated_at, id) < ($2::timestamptz, $3::uuid))
       ORDER BY updated_at DESC, id DESC
       LIMIT $4`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, CONVERSATION_PAGE_SIZE + 1]
    )
    const pageRows = result.rows.slice(0, CONVERSATION_PAGE_SIZE)
    const nextCursor = result.rows.length > CONVERSATION_PAGE_SIZE
      ? encodeCursor('conversations', { at: pageRows.at(-1)!.cursorAt, id: pageRows.at(-1)!.id })
      : null
    const conversations = pageRows.map(({ id, title, cursorAt }) => ({
      id, title, updatedAt: cursorAt
    }))

    return noStore(NextResponse.json({ conversations, nextCursor }))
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
