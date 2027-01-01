import { cursorFromRequest, encodeCursor, type PageCursor } from '@/lib/cursor'
import { assistantExportOptions, extractAssistantResponse, flattenAssistantDocuments, type ExportOption } from '@/lib/assistant-response'
import { getPool } from '@/lib/db'
import { ConversationEntity } from '@/lib/entities/conversation'
import { getOrmDataSource } from '@/lib/orm'

export const MESSAGE_PAGE_SIZE = 50

export type ConversationHistoryPage = {
  conversation: {
    id: string
    title: string
    updatedAt: Date
  }
  messages: {
    id: string
    role: 'user' | 'assistant'
    content: string
    exportOptions?: ExportOption[]
    includeInContext: boolean
    createdAt: Date
  }[]
  nextCursor: string | null
}

type MessageRow = ConversationHistoryPage['messages'][number] & {
  cursorAt: string
}

export async function getConversationHistoryPage(
  userId: string,
  conversationId: string,
  cursor: PageCursor | null
): Promise<ConversationHistoryPage | null> {
  const dataSource = await getOrmDataSource()
  const ownedConversation = await dataSource
    .getRepository(ConversationEntity)
    .findOne({
      select: { id: true, title: true, updatedAt: true },
      where: { id: conversationId, userId }
    })
  if (!ownedConversation) return null

  const result = await getPool().query<MessageRow>(
    `SELECT m.id, m.role, m.content, m.include_in_context AS "includeInContext",
            m.created_at AS "createdAt",
            to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
     FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.id = $1 AND c.user_id = $2
       AND ($3::timestamptz IS NULL OR
            (m.created_at, CASE m.role WHEN 'user' THEN 0 ELSE 1 END, m.id) <
            ($3::timestamptz, $4::int, $5::uuid))
     ORDER BY m.created_at DESC, CASE m.role WHEN 'user' THEN 0 ELSE 1 END DESC, m.id DESC
     LIMIT $6`,
    [
      conversationId,
      userId,
      cursor?.at ?? null,
      cursor?.role === 'user' ? 0 : cursor ? 1 : null,
      cursor?.id ?? null,
      MESSAGE_PAGE_SIZE + 1
    ]
  )

  const messages = result.rows.slice(0, MESSAGE_PAGE_SIZE).reverse()
  const hasMore = result.rows.length > MESSAGE_PAGE_SIZE
  const oldestMessage = messages[0]
  const nextCursor = hasMore && oldestMessage
    ? encodeCursor('messages', {
        at: oldestMessage.cursorAt,
        id: oldestMessage.id,
        role: oldestMessage.role
      })
    : null
  const publicMessages = messages.map(({ id, role, content, includeInContext, createdAt }) => {
    const documents = role === 'assistant' ? extractAssistantResponse(content) : null
    return {
      id, role, content: documents === null ? content : flattenAssistantDocuments(documents),
      includeInContext, createdAt,
      ...(documents === null ? {} : { exportOptions: assistantExportOptions(documents) })
    }
  })

  return {
    conversation: {
      id: ownedConversation.id,
      title: ownedConversation.title,
      updatedAt: ownedConversation.updatedAt
    },
    messages: publicMessages,
    nextCursor
  }
}

export function messageCursorFromUrl(url: URL): PageCursor | null {
  return cursorFromRequest(url, 'messages')
}
