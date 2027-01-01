import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'
import {
  captureChatSession,
  conversationsKey,
  exportMessageToDocs,
  fetchHistoryPage,
  flattenConversations,
  flattenMessages,
  historyKey,
  historyQueryOptions,
  mergeLatestConversations,
  mergeLatestMessages,
  prependConversation,
  sendChatMessage,
  syncConversations,
  syncErrorKey,
  syncHistory,
  updateCache,
  type ConversationsData,
  type HistoryData,
  type HistoryPage
} from '../lib/chat'

const conversation = (id: string, updatedAt = '2027-01-01T00:00:00.000Z') => ({ id, title: id, updatedAt })
const message = (id: string) => ({ id, role: 'user' as const, content: id, includeInContext: true, createdAt: '2027-01-01T00:00:00.000Z' })
const history = (ids: string[], nextCursor: string | null): HistoryPage =>
  ({ conversation: conversation('c'), messages: ids.map(message), nextCursor })
const historyData = (...pages: HistoryPage[]): HistoryData => ({ pages, pageParams: pages.map((_, index) => index ? `p${index}` : null) })
const ids = (data: HistoryData | undefined) => flattenMessages(data?.pages ?? []).map((item) => item.id)
const listData = (...pages: ConversationsData['pages']): ConversationsData => ({ pages, pageParams: pages.map((_, index) => index ? `p${index}` : null) })
const listIds = (data: ConversationsData | undefined) => flattenConversations(data?.pages ?? []).map((item) => item.id)

test('orders history from the oldest loaded page without re-sorting equal timestamps', () => {
  assert.deepEqual(ids(historyData(history(['z', 'a'], 'p1'), history(['y', 'b', 'z'], null))), ['y', 'b', 'z', 'a'])
})

test('merges the latest messages and keeps older pages and their cursor', () => {
  const data = historyData(history(['3', '4'], 'p1'), history(['1', '2'], 'p2'))
  const merged = mergeLatestMessages(data, history(['4', '5', '6'], 'moved'))
  assert.deepEqual(ids(merged), ['1', '2', '3', '4', '5', '6'])
  assert.equal(merged?.pages.at(-1)?.nextCursor, 'p2')
  assert.deepEqual(merged?.pageParams, data.pageParams)
})

test('never replaces cached history with a partial page that does not reach it', () => {
  const data = historyData(history(['1', '2'], 'p1'))
  assert.equal(mergeLatestMessages(data, history(['8', '9'], 'next')), data)
  assert.deepEqual(ids(mergeLatestMessages(data, history(['1', '2', '3'], null))), ['1', '2', '3'])
  assert.equal(mergeLatestMessages(undefined, history(['1'], null)), undefined)
})

test('moves updated and new conversations to the top without losing or repeating pages', () => {
  const data = listData(
    { conversations: [conversation('a'), conversation('b')], nextCursor: 'p1' },
    { conversations: [conversation('c'), conversation('d')], nextCursor: 'p2' }
  )
  const merged = mergeLatestConversations(data, { conversations: [conversation('d', 'newer'), conversation('a')], nextCursor: 'moved' })
  assert.deepEqual(listIds(merged), ['d', 'a', 'b', 'c'])
  assert.equal(merged?.pages.at(-1)?.nextCursor, 'p2')
  assert.deepEqual(listIds(prependConversation(merged, conversation('c'))), ['c', 'd', 'a', 'b'])
  assert.equal(mergeLatestConversations(data, { conversations: [conversation('x')], nextCursor: 'next' }), data)
  // A row this client prepended is no evidence that nothing is missing below it.
  const prepended = prependConversation(data, conversation('n'))
  assert.equal(mergeLatestConversations(prepended, { conversations: [conversation('n')], nextCursor: 'next' }), prepended)
})

test('does not treat a microsecond update as an unchanged conversation', () => {
  const data = listData({
    conversations: [conversation('a', '2027-01-01T00:00:00.000001Z')],
    nextCursor: 'older'
  })
  const latest = {
    conversations: [conversation('a', '2027-01-01T00:00:00.000002Z')],
    nextCursor: 'gap'
  }

  assert.equal(mergeLatestConversations(data, latest), data)
})

type Reply = { body: unknown, status?: number }

// Serves queued replies per URL; the last reply of a URL keeps being served.
function serve(t: TestContext, replies: Record<string, Reply[]>) {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    const queue = replies[url]
    assert.ok(queue, `Unexpected request ${url}`)
    const { body, status = 200 } = queue.length > 1 ? queue.shift()! : queue[0]
    return Response.json(await body, { status })
  })
  return requests
}

test('invalid chat responses and export links do not expose technical details', async (t) => {
  t.mock.method(console, 'error', () => {})
  serve(t, {
    '/api/chat': [{ body: { conversationId: 'other', userMessageId: 'message' } }],
    '/api/docs/export': [
      { body: { documentUrl: 'not a URL' } },
      { body: { documentUrl: 'https://other.example/document' } }
    ]
  })

  await assert.rejects(
    sendChatMessage({ conversationId: 'c', clientMessageId: 'message', message: 'Hello' }),
    { message: 'Could not send your message. Please try again.' }
  )
  for (let index = 0; index < 2; index++) {
    await assert.rejects(exportMessageToDocs('message'), {
      message: 'The document may have been created, but its link could not be opened. Check Google Drive.'
    })
  }
})

test('cancelling an in-flight history request aborts fetch without logging a network error', async (t) => {
  const controller = new AbortController()
  const aborted = new DOMException('The operation was aborted', 'AbortError')
  const log = t.mock.method(console, 'error', () => {})
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    assert.strictEqual(init?.signal, controller.signal)
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(aborted), { once: true })
    })
  })

  const pending = fetchHistoryPage('c', null, controller.signal)
  controller.abort()
  await assert.rejects(pending, (error) => error === aborted)
  assert.equal(log.mock.callCount(), 0)
})

test('history preserves cancellation while reading the response body', async (t) => {
  const controller = new AbortController()
  const aborted = new DOMException('The operation was aborted', 'AbortError')
  const log = t.mock.method(console, 'error', () => {})
  const response = new Response('{}')
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  t.mock.method(response, 'json', () => new Promise((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(aborted), { once: true })
    markStarted()
  }))
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    assert.strictEqual(init?.signal, controller.signal)
    return response
  })

  const pending = fetchHistoryPage('c', null, controller.signal)
  await started
  controller.abort()
  await assert.rejects(pending, (error) => error === aborted)
  assert.equal(log.mock.callCount(), 0)
})

function createClient(t: TestContext) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  t.after(() => client.clear())
  return client
}

function observe<T>(t: TestContext, client: QueryClient, options: T) {
  const observer = new InfiniteQueryObserver(client, options as ReturnType<typeof historyQueryOptions>)
  t.after(observer.subscribe(() => {}))
  return observer
}

const historyUrl = '/api/conversations/c'
const cached = (client: QueryClient) => ids(client.getQueryData<HistoryData>(historyKey('c')))
const syncError = (client: QueryClient) => client.getQueryData(syncErrorKey(historyKey('c')))
const seed = (client: QueryClient) => client.setQueryData(historyKey('c'), historyData(history(['1', '2'], 'old')))

test('joins distant newer pages to the cached history without a gap', async (t) => {
  const requests = serve(t, {
    [historyUrl]: [{ body: history(['7', '8'], 'a') }],
    [`${historyUrl}?cursor=a`]: [{ body: history(['5', '6'], 'b') }],
    [`${historyUrl}?cursor=b`]: [{ body: history(['2', '3', '4'], 'c') }]
  })
  const client = createClient(t)
  seed(client)
  assert.equal(await syncHistory(client, 'c', captureChatSession(client)), true)
  assert.deepEqual(cached(client), ['1', '2', '3', '4', '5', '6', '7', '8'])
  assert.equal(client.getQueryData<HistoryData>(historyKey('c'))?.pages.at(-1)?.nextCursor, 'old')
  assert.equal(requests.length, 3)
})

test('keeps the visible history when joining fails and joins it on retry', async (t) => {
  serve(t, {
    [historyUrl]: [{ body: history(['7', '8'], 'a') }],
    [`${historyUrl}?cursor=a`]: [{ body: { error: 'Offline' }, status: 500 }, { body: history(['2', '3'], 'b') }]
  })
  const client = createClient(t)
  seed(client)
  assert.equal(await syncHistory(client, 'c', captureChatSession(client)), false)
  assert.deepEqual(cached(client), ['1', '2'])
  assert.equal(syncError(client), 'Offline')
  assert.equal(await syncHistory(client, 'c', captureChatSession(client)), true)
  assert.deepEqual(cached(client), ['1', '2', '3', '7', '8'])
  assert.equal(syncError(client), null)
})

test('reports a cursor cycle while joining and keeps the cached history', async (t) => {
  const requests = serve(t, {
    [historyUrl]: [{ body: history(['7'], 'a') }],
    [`${historyUrl}?cursor=a`]: [{ body: history(['6'], 'b') }],
    [`${historyUrl}?cursor=b`]: [{ body: history(['5'], 'a') }]
  })
  const client = createClient(t)
  seed(client)
  assert.equal(await syncHistory(client, 'c', captureChatSession(client)), false)
  assert.deepEqual(cached(client), ['1', '2'])
  assert.match(String(syncError(client)), /Could not load this content/)
  assert.equal(requests.length, 3)
})

test('joins distant conversation pages and keeps the list when that fails', async (t) => {
  const page = (names: string[], nextCursor: string | null) => ({ conversations: names.map((name) => conversation(name)), nextCursor })
  serve(t, {
    '/api/conversations': [{ body: page(['x'], 'a') }],
    '/api/conversations?cursor=a': [{ body: { error: 'Offline' }, status: 500 }, { body: page(['y', 'a'], 'b') }]
  })
  const client = createClient(t)
  client.setQueryData(conversationsKey, listData(page(['a', 'b'], 'old')))
  const list = () => listIds(client.getQueryData<ConversationsData>(conversationsKey))
  assert.equal(await syncConversations(client, captureChatSession(client)), false)
  assert.deepEqual(list(), ['a', 'b'])
  assert.equal(client.getQueryData(syncErrorKey(conversationsKey)), 'Offline')
  assert.equal(await syncConversations(client, captureChatSession(client)), true)
  assert.deepEqual(list(), ['x', 'y', 'a', 'b'])
})

test('updates the cache shown by a newer view after the sending view is gone', async (t) => {
  serve(t, {
    [historyUrl]: [{ body: history(['1'], null) }, { body: history(['1', 'sent'], null) }, { body: history(['1', 'sent', 'reply'], null) }]
  })
  const client = createClient(t)
  const oldView = new InfiniteQueryObserver(client, historyQueryOptions('c'))
  const leave = oldView.subscribe(() => {})
  await client.getQueryCache().find({ queryKey: historyKey('c') })!.fetch()
  const sameSession = captureChatSession(client)
  leave()

  const newView = observe(t, client, historyQueryOptions('c'))
  await syncHistory(client, 'c', captureChatSession(client))
  assert.deepEqual(cached(client), ['1', 'sent'])
  // The send started by the old view completes now.
  assert.equal(await syncHistory(client, 'c', sameSession), true)
  assert.deepEqual(flattenMessages(newView.getCurrentResult().data!.pages).map((item) => item.id), ['1', 'sent', 'reply'])
})

test('requests the first page again when it was still loading at the time of the reply', async (t) => {
  let release: (page: HistoryPage) => void = () => {}
  const stale = new Promise<HistoryPage>((resolve) => { release = resolve })
  serve(t, { [historyUrl]: [{ body: stale }, { body: history(['sent', 'reply'], null) }] })
  const client = createClient(t)
  const sameSession = captureChatSession(client)
  observe(t, client, historyQueryOptions('c'))
  assert.equal(await syncHistory(client, 'c', sameSession), true)
  release(history(['sent'], null))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(cached(client), ['sent', 'reply'])
})

for (const change of ['sign out', 'another user'] as const) {
  test(`writes nothing for a request that outlives the session: ${change}`, async (t) => {
    let release: (page: HistoryPage) => void = () => {}
    const reply = new Promise<HistoryPage>((resolve) => { release = resolve })
    const requests = serve(t, { [historyUrl]: [{ body: reply }] })
    const client = createClient(t)
    client.setQueryData(['session'], { user: { email: 'a@example.test' } })
    seed(client)
    const sameSession = captureChatSession(client)
    const inFlight = syncHistory(client, 'c', sameSession)
    await new Promise((resolve) => setImmediate(resolve))

    if (change === 'sign out') client.clear()
    client.setQueryData(['session'], { user: { email: change === 'sign out' ? 'a@example.test' : 'b@example.test' } })
    seed(client)
    release(history(['1', '2', 'private'], null))

    assert.equal(await inFlight, false)
    assert.equal(await syncHistory(client, 'c', sameSession), false)
    assert.deepEqual(cached(client), ['1', '2'])
    assert.equal(requests.length, 1)
  })
}

test('rejects missing or malformed cursors and conversations', async (t) => {
  const valid = history(['1'], null)
  const pages = [
    { ...valid, nextCursor: undefined },
    { ...valid, nextCursor: '' },
    { ...valid, nextCursor: 5 },
    { ...valid, nextCursor: 'used' },
    { ...valid, messages: [], nextCursor: 'next' },
    { ...valid, conversation: undefined },
    { ...valid, conversation: conversation('other') },
    { ...valid, messages: [{}] }
  ]
  serve(t, { [`${historyUrl}?cursor=used`]: pages.map((body) => ({ body })) })
  for (let index = 0; index < pages.length; index++) {
    await assert.rejects(fetchHistoryPage('c', 'used'), /Could not load this content/, `page ${index}`)
  }
})

test('shows a repeated cursor as a retryable next-page error and keeps loaded pages', async (t) => {
  serve(t, {
    [historyUrl]: [{ body: history(['3'], 'a') }],
    [`${historyUrl}?cursor=a`]: [{ body: history(['2'], 'b') }],
    [`${historyUrl}?cursor=b`]: [{ body: history(['1'], 'a') }, { body: history(['1'], null) }]
  })
  const client = createClient(t)
  const observer = observe(t, client, historyQueryOptions('c'))
  await client.getQueryCache().find({ queryKey: historyKey('c') })!.fetch()
  await observer.fetchNextPage()
  const failed = await observer.fetchNextPage()
  assert.equal(failed.isFetchNextPageError, true)
  assert.equal(failed.hasNextPage, true)
  assert.deepEqual(cached(client), ['2', '3'])
  const retried = await observer.fetchNextPage()
  assert.equal(retried.isFetchNextPageError, false)
  assert.equal(retried.hasNextPage, false)
  assert.deepEqual(cached(client), ['1', '2', '3'])
})


test('requests an older page once and keeps a cache update made while it was in flight', async (t) => {
  const requests: string[] = []
  const releases: (() => void)[] = []
  t.mock.method(globalThis, 'fetch', (url: string) => {
    requests.push(url)
    if (!url.includes('cursor')) return Promise.resolve(Response.json(history(['2'], 'older')))
    return new Promise<Response>((resolve) => releases.push(() => resolve(Response.json(history(['1'], null)))))
  })
  const client = new QueryClient()
  const options = historyQueryOptions('c')
  const observer = new InfiniteQueryObserver(client, options)
  const unsubscribe = observer.subscribe(() => {})
  t.after(() => {
    unsubscribe()
    client.clear()
  })
  await client.getQueryCache().find({ queryKey: options.queryKey })!.fetch()

  const first = observer.fetchNextPage({ cancelRefetch: false })
  const second = observer.fetchNextPage({ cancelRefetch: false })
  updateCache<HistoryData>(client, options.queryKey, (data) => mergeLatestMessages(data, history(['2', '3'], 'moved')))
  releases.forEach((release) => release())
  await Promise.all([first, second])
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(requests, ['/api/conversations/c', '/api/conversations/c?cursor=older'])
  assert.deepEqual(ids(client.getQueryData<HistoryData>(options.queryKey)), ['1', '2', '3'])
  assert.equal(observer.getCurrentResult().hasNextPage, false)
})
