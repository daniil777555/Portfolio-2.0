import { infiniteQueryOptions, type InfiniteData, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type { ChatMessage, Conversation } from '@/components/types'
import { fetchForUser, readJsonForUser } from '@/lib/client-request'
import { readError } from '@/lib/materials'

export type ConversationsPage = { conversations: Conversation[], nextCursor: string | null }
export type HistoryPage = { conversation: Conversation, messages: ChatMessage[], nextCursor: string | null }
export type ConversationsData = InfiniteData<ConversationsPage, string | null>
export type HistoryData = InfiniteData<HistoryPage, string | null>

export const conversationsKey = ['chat', 'conversations'] as const
export const historyKey = (id: string) => ['chat', 'history', id] as const

// Once invalidated, a selection stays closed even if the user or route returns.
export function retainExportSelection<T extends { userEmail: string, pathname: string }>(
  selection: T | null,
  userEmail: string | null,
  pathname: string
): T | null {
  if (!selection || userEmail === null || selection.userEmail !== userEmail || selection.pathname !== pathname) return null
  return selection
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetchForUser(url, init)
  const data = await readJsonForUser(response, init.signal)
  if (!response.ok || !data || typeof data !== 'object') throw new Error(readError(data))
  return data as T
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return requestJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

const withCursor = (url: string, cursor: string | null) => cursor === null ? url : `${url}?cursor=${encodeURIComponent(cursor)}`

const invalidPage = () => new Error('Could not load this content. Please try again.')

const hasId = (value: unknown): value is { id: string } =>
  !!value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string'

// Anything but `null` or a new cursor on a page with rows would end or loop paging unnoticed.
function checkPage(items: unknown, nextCursor: unknown, cursor: string | null) {
  if (!Array.isArray(items) || !items.every(hasId)) throw invalidPage()
  if (nextCursor === null) return
  if (typeof nextCursor !== 'string' || !nextCursor || nextCursor === cursor || items.length === 0) throw invalidPage()
}

// Catches longer cursor cycles, using only the pages that precede the requested one.
function checkCycle(params: unknown[] | undefined, cursor: string | null, nextCursor: string | null) {
  if (nextCursor === null || !params) return
  const index = params.indexOf(cursor)
  if ((index < 0 ? params : params.slice(0, index)).includes(nextCursor)) throw invalidPage()
}

export async function fetchConversationsPage(cursor: string | null, signal?: AbortSignal) {
  const page = await requestJson<ConversationsPage>(withCursor('/api/conversations', cursor), { cache: 'no-store', signal })
  checkPage(page.conversations, page.nextCursor, cursor)
  return page
}

export async function fetchHistoryPage(id: string, cursor: string | null, signal?: AbortSignal) {
  const url = withCursor(`/api/conversations/${encodeURIComponent(id)}`, cursor)
  const page = await requestJson<HistoryPage>(url, { cache: 'no-store', signal })
  if (!hasId(page.conversation) || page.conversation.id.toLowerCase() !== id.toLowerCase()) throw invalidPage()
  checkPage(page.messages, page.nextCursor, cursor)
  for (const message of page.messages) {
    if (message.exportOptions === undefined) continue
    if (!Array.isArray(message.exportOptions) || message.exportOptions.length === 0 ||
      !message.exportOptions.every((option, index) =>
        option && option.index === index && ['CV', 'CoverLetter', 'Other'].includes(option.type)
      )) throw invalidPage()
  }
  return page
}

const nextPageParam = (lastPage: { nextCursor: string | null }) => lastPage.nextCursor ?? undefined

// Loaded pages are never refetched as a whole; newer data is merged from the latest pages.
export const conversationsQueryOptions = infiniteQueryOptions({
  queryKey: conversationsKey,
  queryFn: async ({ pageParam, signal, client }) => {
    const page = await fetchConversationsPage(pageParam, signal)
    checkCycle(client.getQueryData<ConversationsData>(conversationsKey)?.pageParams, pageParam, page.nextCursor)
    return page
  },
  initialPageParam: null as string | null,
  getNextPageParam: nextPageParam,
  staleTime: Infinity
})

export function historyQueryOptions(id: string) {
  return infiniteQueryOptions({
    queryKey: historyKey(id),
    queryFn: async ({ pageParam, signal, client }) => {
      const page = await fetchHistoryPage(id, pageParam, signal)
      checkCycle(client.getQueryData<HistoryData>(historyKey(id))?.pageParams, pageParam, page.nextCursor)
      return page
    },
    initialPageParam: null as string | null,
    getNextPageParam: nextPageParam,
    staleTime: Infinity
  })
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

// Server order is kept as is: its timestamps are more precise than JavaScript dates.
export function flattenConversations(pages: ConversationsPage[]): Conversation[] {
  return uniqueById(pages.flatMap((page) => page.conversations))
}

// The first page is the newest one, so history reads from the last loaded page to the first.
export function flattenMessages(pages: HistoryPage[]): ChatMessage[] {
  return uniqueById([...pages].reverse().flatMap((page) => page.messages))
}

// A row added by this client does not show that the rows below it are contiguous.
type CachedConversation = Conversation & { unsynced?: boolean }

function conversationsConnect(data: ConversationsData, latest: Conversation[]) {
  const synced = new Map(flattenConversations(data.pages)
    .filter((item: CachedConversation) => !item.unsynced)
    .map((item) => [item.id, item.updatedAt]))
  // Only an unchanged row counts: an updated one has moved and proves nothing.
  return latest.some((item) => synced.get(item.id) === item.updatedAt)
}

function messagesConnect(data: HistoryData, latest: ChatMessage[]) {
  const ids = new Set(latest.map((message) => message.id))
  return data.pages.some((page) => page.messages.some((message) => ids.has(message.id)))
}

// `latest` is either complete (no cursor) or must reach the cached rows; otherwise nothing changes.
export function mergeLatestConversations(data: ConversationsData | undefined, latest: ConversationsPage): ConversationsData | undefined {
  if (!data) return data
  if (!latest.nextCursor || flattenConversations(data.pages).length === 0) return { pages: [latest], pageParams: [null] }
  if (!conversationsConnect(data, latest.conversations)) return data
  const ids = new Set(latest.conversations.map((item) => item.id))
  return {
    ...data,
    pages: data.pages.map((page, index) => {
      const kept = page.conversations.filter((item) => !ids.has(item.id))
      return { ...page, conversations: index === 0 ? [...latest.conversations, ...kept] : kept }
    })
  }
}

export function prependConversation(data: ConversationsData | undefined, conversation: Conversation): ConversationsData | undefined {
  if (!data) return data
  const added: CachedConversation = { ...conversation, unsynced: true }
  return {
    ...data,
    pages: data.pages.map((page, index) => {
      const kept = page.conversations.filter((item) => item.id !== conversation.id)
      return { ...page, conversations: index === 0 ? [added, ...kept] : kept }
    })
  }
}

export function mergeLatestMessages(data: HistoryData | undefined, latest: HistoryPage): HistoryData | undefined {
  if (!data) return data
  if (!latest.nextCursor || flattenMessages(data.pages).length === 0) return { pages: [latest], pageParams: [null] }
  if (!messagesConnect(data, latest.messages)) return data
  const ids = new Set(latest.messages.map((message) => message.id))
  const [first, ...older] = data.pages
  return {
    ...data,
    pages: [{
      ...first,
      conversation: latest.conversation,
      messages: [...first.messages.filter((message) => !ids.has(message.id)), ...latest.messages]
    }, ...older]
  }
}

// Walks from the newest page until it reaches cached rows or the end of the server data.
async function fetchUntilConnected<P extends { nextCursor: string | null }>(
  fetchPage: (cursor: string | null) => Promise<P>,
  rows: (page: P) => { id: string }[],
  connects: (page: P) => boolean,
  isCurrent: () => boolean
): Promise<P[] | null> {
  const pages: P[] = []
  const cursors = new Set<string>()
  const ids = new Set<string>()
  let cursor: string | null = null
  for (;;) {
    const page: P = await fetchPage(cursor)
    if (!isCurrent()) return null
    pages.push(page)
    if (page.nextCursor === null || connects(page)) return pages
    const size = ids.size
    for (const row of rows(page)) ids.add(row.id)
    if (cursors.has(page.nextCursor) || ids.size === size) throw invalidPage()
    cursors.add(page.nextCursor)
    cursor = page.nextCursor
  }
}

// Sign out clears the cache, which drops this marker: work started before it must not write.
export function captureChatSession(client: QueryClient): () => boolean {
  const cache = client.getQueryCache()
  const marker = cache.build(client, { queryKey: ['chat', 'session-marker'], gcTime: Infinity })
  const userEmail = () => client.getQueryData<{ user: { email: string } | null }>(['session'])?.user?.email
  const owner = userEmail()
  return () => Object.is(cache.get(marker.queryHash), marker) && userEmail() === owner
}

// Kept in the cache, so a view mounted later also sees a failed refresh and can retry it.
export const syncErrorKey = (queryKey: QueryKey) => ['chat', 'sync-error', ...queryKey]

const syncVersions = new WeakMap<QueryClient, Map<string, number>>()

// Makes earlier latest-page requests for this key obsolete, including those of unmounted views.
export function supersedeSync(client: QueryClient, queryKey: QueryKey): () => boolean {
  const versions = syncVersions.get(client) ?? new Map<string, number>()
  syncVersions.set(client, versions)
  const key = JSON.stringify(queryKey)
  const version = (versions.get(key) ?? 0) + 1
  versions.set(key, version)
  return () => versions.get(key) === version
}

// Every latest-page request gets its own key, so it can never join an older one.
let latestRequest = 0

function fetchLatestPage<P>(client: QueryClient, queryFn: (signal: AbortSignal) => Promise<P>) {
  return client.fetchQuery({
    queryKey: ['chat', 'latest', ++latestRequest],
    queryFn: ({ signal }) => queryFn(signal),
    gcTime: 0
  })
}

async function sync<T>(
  client: QueryClient,
  queryKey: QueryKey,
  sameSession: () => boolean,
  apply: (data: T, isCurrent: () => boolean) => Promise<void>,
  failure: string
): Promise<boolean> {
  const cache = client.getQueryCache()
  const query = cache.find({ queryKey, exact: true })
  if (!query || !sameSession()) return false
  const isLatest = supersedeSync(client, queryKey)
  const isCurrent = () => sameSession() && isLatest() && cache.get(query.queryHash) === query
  const errorKey = syncErrorKey(queryKey)
  client.setQueryData(errorKey, null)
  const data = client.getQueryData<T>(queryKey)
  if (data === undefined) {
    // A first page requested before now may predate the change, so it is requested again.
    await client.cancelQueries({ queryKey, exact: true })
    if (!isCurrent()) return false
    await client.refetchQueries({ queryKey, exact: true })
    return isCurrent() && client.getQueryData(queryKey) !== undefined
  }
  try {
    await apply(data, isCurrent)
    return isCurrent()
  } catch (error) {
    if (isCurrent()) client.setQueryData(errorKey, error instanceof Error ? error.message : failure)
    return false
  }
}

export function syncHistory(client: QueryClient, id: string, sameSession: () => boolean) {
  const queryKey = historyKey(id)
  return sync<HistoryData>(client, queryKey, sameSession, async (data, isCurrent) => {
    const pages = await fetchUntilConnected(
      (cursor) => fetchLatestPage(client, (signal) => fetchHistoryPage(id, cursor, signal)),
      (page) => page.messages,
      (page) => flattenMessages(data.pages).length === 0 || messagesConnect(data, page.messages),
      isCurrent
    )
    if (!pages) return
    // An empty cache has nothing to connect to, so its first page keeps its own cursor.
    const latest: HistoryPage = {
      conversation: pages[0].conversation,
      messages: flattenMessages(pages),
      nextCursor: pages.at(-1)!.nextCursor
    }
    updateCache<HistoryData>(client, queryKey, (current) => mergeLatestMessages(current, latest), isCurrent)
  }, 'Could not load conversation history.')
}

export function syncConversations(client: QueryClient, sameSession: () => boolean) {
  return sync<ConversationsData>(client, conversationsKey, sameSession, async (data, isCurrent) => {
    const pages = await fetchUntilConnected(
      (cursor) => fetchLatestPage(client, (signal) => fetchConversationsPage(cursor, signal)),
      (page) => page.conversations,
      (page) => flattenConversations(data.pages).length === 0 || conversationsConnect(data, page.conversations),
      isCurrent
    )
    if (!pages) return
    const latest: ConversationsPage = {
      conversations: flattenConversations(pages),
      nextCursor: pages.at(-1)!.nextCursor
    }
    updateCache<ConversationsData>(client, conversationsKey, (current) => mergeLatestConversations(current, latest), isCurrent)
  }, 'Could not load conversations.')
}

// An in-flight page request replaces the cache with the pages it started from, so apply again after it.
export function updateCache<T>(client: QueryClient, queryKey: QueryKey, update: (data: T | undefined) => T | undefined, isCurrent: () => boolean = () => true) {
  const query = client.getQueryCache().find({ queryKey, exact: true })
  if (!query) return
  client.setQueryData<T>(queryKey, update)
  if (query.state.fetchStatus !== 'fetching') return
  void query.fetch().catch(() => undefined).then(() => {
    if (isCurrent() && client.getQueryCache().find({ queryKey, exact: true }) === query) {
      client.setQueryData<T>(queryKey, update)
    }
  })
}

export async function createConversation(title: string): Promise<Conversation> {
  const data = await postJson<{ conversation: Conversation }>('/api/conversations', { title })
  return data.conversation
}

export async function sendChatMessage(request: { conversationId: string, message: string, clientMessageId: string }) {
  const data = await postJson<{ conversationId: string, reply: string, userMessageId: string, assistantMessageId: string }>('/api/chat', request)
  if (data.conversationId !== request.conversationId || data.userMessageId !== request.clientMessageId) {
    console.error('Chat response did not match the request')
    throw new Error('Could not send your message. Please try again.')
  }
  return data
}

export async function exportMessageToDocs(messageId: string, documentIndex?: number): Promise<URL> {
  const data = await postJson<{ documentUrl: string }>('/api/docs/export', { messageId, documentIndex })
  let url: URL
  try {
    url = new URL(data.documentUrl)
  } catch {
    console.error('Google Docs export returned an invalid link')
    throw new Error('The document may have been created, but its link could not be opened. Check Google Drive.')
  }

  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') {
    console.error('Google Docs export returned an invalid link')
    throw new Error('The document may have been created, but its link could not be opened. Check Google Drive.')
  }
  return url
}

export async function exportMessageToPdf(messageId: string, documentIndex?: number): Promise<Blob> {
  const response = await fetchForUser('/api/pdf/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messageId, documentIndex })
  })
  if (!response.ok) throw new Error(readError(await readJsonForUser(response)))
  if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
    throw new Error('The PDF could not be downloaded. Please try again.')
  }
  return response.blob()
}
