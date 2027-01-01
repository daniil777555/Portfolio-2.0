import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getConversationHistoryPage, messageCursorFromUrl } from '@/lib/conversation-history'

type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const { id } = await context.params
    if (!z.uuid().safeParse(id).success) throw new HttpError('Conversation not found.', 404)
    const page = await getConversationHistoryPage(userId, id, messageCursorFromUrl(new URL(request.url)))
    if (!page) throw new HttpError('Conversation not found.', 404)
    return noStore(NextResponse.json(page))
  } catch (error) {
    return noStore(apiError(error, 'Conversation history'))
  }
}
