import type { QueryClient } from '@tanstack/react-query'
import {
  captureChatSession,
  conversationsKey,
  createConversation,
  historyKey,
  prependConversation,
  sendChatMessage,
  supersedeSync,
  syncConversations,
  syncHistory,
  updateCache,
  type ConversationsData,
  type HistoryData
} from '@/lib/chat'

// Send state lives in the query cache: it outlives the chat view, and sign out clears it.
export const sendsKey = ['chat', 'sends'] as const
export const draftKey = ['chat', 'draft'] as const
export const sendMutationKey = ['chat', 'send'] as const

// The current new-chat view. It gets a conversation once its first message has created one.
export type ChatDraft = { id: string, conversationId: string | null }

export type ChatSend = {
  clientMessageId: string
  draftId: string
  conversationId: string | null
  text: string
  createdAt: string
  // Blocks another send to the same chat.
  pending: boolean
  // Removed once the refreshed history has been loaded.
  awaitingHistory: boolean
  // The request failed and the text has not yet been put back into the composer.
  restore: boolean
  // Kept only to restore the text; no message is shown.
  hidden: boolean
}

export type ChatSendVariables = {
  clientMessageId: string
  draftId: string
  conversationId: string | null
  text: string
  sameSession: () => boolean
}

type Notify = (variant: 'error', message: string) => void

function write<T>(client: QueryClient, queryKey: readonly string[], value: T) {
  // Built explicitly so that it is not garbage collected while no view is mounted.
  client.getQueryCache().build(client, { queryKey, gcTime: Infinity })
  client.setQueryData(queryKey, value)
}

const getSends = (client: QueryClient) => client.getQueryData<ChatSend[]>(sendsKey) ?? []

function updateSend(client: QueryClient, clientMessageId: string, change: Partial<ChatSend>) {
  write(client, sendsKey, getSends(client).map((send) => send.clientMessageId === clientMessageId ? { ...send, ...change } : send))
}

export const getDraft = (client: QueryClient) => client.getQueryData<ChatDraft>(draftKey)

export function resetDraft(client: QueryClient): ChatDraft {
  const draft = { id: crypto.randomUUID(), conversationId: null }
  write<ChatDraft>(client, draftKey, draft)
  return draft
}

// A send without a conversation yet belongs to the new-chat view it was typed in.
export function belongsToChat(send: ChatSend, conversationId: string | null, draftId: string | undefined) {
  return conversationId
    ? send.conversationId === conversationId
    : send.conversationId === null && send.draftId === draftId
}

// Registers the message synchronously, so a second send to the same chat is refused at once.
export function beginChatSend(client: QueryClient, conversationId: string | null, text: string): ChatSendVariables | null {
  const draft = getDraft(client) ?? resetDraft(client)
  // The new chat already has a conversation that its view is about to open.
  if (!conversationId && draft.conversationId) return null
  if (getSends(client).some((send) => send.pending && belongsToChat(send, conversationId, draft.id))) return null
  const clientMessageId = crypto.randomUUID()
  write<ChatSend[]>(client, sendsKey, [...getSends(client), {
    clientMessageId,
    draftId: draft.id,
    conversationId,
    text,
    createdAt: new Date().toISOString(),
    pending: true,
    awaitingHistory: false,
    restore: false,
    hidden: false
  }])
  return { clientMessageId, draftId: draft.id, conversationId, text, sameSession: captureChatSession(client) }
}

// Returns the text of a failed send once.
export function takeRestoredText(client: QueryClient, clientMessageId: string): string | null {
  const send = getSends(client).find((item) => item.clientMessageId === clientMessageId)
  if (!send?.restore) return null
  if (send.hidden) write(client, sendsKey, getSends(client).filter((item) => item !== send))
  else updateSend(client, clientMessageId, { restore: false })
  return send.text
}

// Drops the local copies of messages that the loaded history now accounts for.
export function clearSettledSends(client: QueryClient, conversationId: string) {
  const settled = (send: ChatSend) => send.conversationId === conversationId && send.awaitingHistory
  write(client, sendsKey, getSends(client).flatMap((send) => {
    if (!settled(send)) return [send]
    return send.restore ? [{ ...send, pending: false, awaitingHistory: false, hidden: true }] : []
  }))
}

export async function refreshSentHistory(client: QueryClient, conversationId: string, sameSession: () => boolean) {
  const loaded = await syncHistory(client, conversationId, sameSession)
  // A history that is no longer cached is loaded afresh by the next view.
  const dropped = !client.getQueryCache().find({ queryKey: historyKey(conversationId), exact: true })
  if (sameSession() && (loaded || dropped)) clearSettledSends(client, conversationId)
}

// Creates the conversation if needed and sends the message, whether or not a view is still mounted.
export async function completeChatSend(client: QueryClient, variables: ChatSendVariables, notify: Notify): Promise<void> {
  const { clientMessageId, draftId, text, sameSession } = variables
  let conversationId = variables.conversationId
  if (!sameSession()) return

  if (!conversationId) {
    let conversation
    try {
      conversation = await createConversation(text.replace(/\s+/g, ' ').slice(0, 80))
    } catch (error) {
      if (!sameSession()) return
      updateSend(client, clientMessageId, { pending: false, restore: true, hidden: true })
      notify('error', error instanceof Error ? error.message : 'Could not create conversation.')
      return
    }
    // Nothing is sent or restored for a session that has ended in the meantime.
    if (!sameSession()) return
    conversationId = conversation.id
    // A new conversation has no history yet, so there is nothing to request.
    write<HistoryData>(client, historyKey(conversationId), {
      pages: [{ conversation, messages: [], nextCursor: null }],
      pageParams: [null]
    })
    updateSend(client, clientMessageId, { conversationId })
    if (getDraft(client)?.id === draftId) write<ChatDraft>(client, draftKey, { id: draftId, conversationId })
    supersedeSync(client, conversationsKey)
    if (client.getQueryData(conversationsKey) === undefined) void syncConversations(client, sameSession)
    else updateCache<ConversationsData>(client, conversationsKey, (data) => prependConversation(data, conversation))
  }

  let failure: string | null = null
  try {
    await sendChatMessage({ conversationId, message: text, clientMessageId })
  } catch (error) {
    failure = error instanceof Error ? error.message : 'The request failed.'
  }
  if (!sameSession()) return
  if (failure !== null) notify('error', `${failure} Check the restored history before resending.`)
  updateSend(client, clientMessageId, { awaitingHistory: true, restore: failure !== null })
  await refreshSentHistory(client, conversationId, sameSession)
  if (!sameSession()) return
  updateSend(client, clientMessageId, { pending: false })
  void syncConversations(client, sameSession)
}
