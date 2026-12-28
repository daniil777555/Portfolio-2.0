import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool } from '@/lib/db'

type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const { id } = await context.params
    if (!z.uuid().safeParse(id).success) throw new HttpError('Conversation not found.', 404)
    const result = await getPool().query(
      `SELECT id, title, updated_at AS "updatedAt" FROM conversations
       WHERE id = $1 AND user_id = $2`,
      [id, userId]
    )
    const conversation = result.rows[0]
    if (!conversation) throw new HttpError('Conversation not found.', 404)
    const messages = await getPool().query(
      `SELECT m.id, m.role, m.content, m.include_in_context AS "includeInContext", m.created_at AS "createdAt"
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE c.id = $1 AND c.user_id = $2
       ORDER BY m.created_at ASC, CASE m.role WHEN 'user' THEN 0 ELSE 1 END ASC, m.id ASC`,
      [id, userId]
    )
    return noStore(NextResponse.json({ conversation, messages: messages.rows }))
  } catch (error) {
    return noStore(apiError(error, 'Conversation history'))
  }
}
