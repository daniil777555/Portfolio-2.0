import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { conversationsKey, historyKey, type ConversationsData, type HistoryData } from '../lib/chat'
import {
  beginChatSend,
  completeChatSend,
  getDraft,
  resetDraft,
  sendMutationKey,
  sendsKey,
  takeRestoredText,
  type ChatSend,
  type ChatSendVariables
} from '../lib/chat-send'

const conversation = { id: 'new', title: 'Hello', updatedAt: '2027-01-01T00:00:00.000Z' }

type Fail = 'create' | 'send' | null

// A fake server whose create and send responses are released by the test.
function serve(t: TestContext, fail: Fail = null) {
  const requests: string[] = []
  const saved: HistoryData['pages'][number]['messages'] = []
  const gates = new Map<string, () => void>()
  const gate = (name: string) => new Promise<void>((resolve) => gates.set(name, resolve))
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    requests.push(`${method} ${url}`)
    if (method === 'POST' && url === '/api/conversations') {
      await gate('create')
      return fail === 'create'
        ? Response.json({ error: 'Create failed' }, { status: 500 })
        : Response.json({ conversation })
    }
    if (url === '/api/chat') {
      const body = JSON.parse(String(init.body))
      await gate('send')
      if (fail === 'send') return Response.json({ error: 'Send failed' }, { status: 500 })
      saved.push({ id: body.clientMessageId, role: 'user', content: body.message, includeInContext: true, createdAt: conversation.updatedAt })
      return Response.json({ conversationId: body.conversationId, userMessageId: body.clientMessageId, assistantMessageId: 'a', reply: 'ok' })
    }
    if (url === '/api/conversations') return Response.json({ conversations: [conversation], nextCursor: null })
    return Response.json({ conversation, messages: saved, nextCursor: null })
  })
  const release = async (name: string) => {
    while (!gates.has(name)) await new Promise((resolve) => setImmediate(resolve))
    gates.get(name)!()
    gates.delete(name)
  }
  return { requests, release }
}

function setup(t: TestContext) {
  const client = new QueryClient()
  t.after(() => client.clear())
  client.setQueryData(['session'], { user: { email: 'a@example.test' } })
  client.setQueryData<ConversationsData>(conversationsKey, { pages: [{ conversations: [], nextCursor: null }], pageParams: [null] })
  const notices: string[] = []
  // Runs the send as the view does, through a mutation that no view has to keep observing.
  const start = (variables: ChatSendVariables) => new MutationObserver(client, {
    mutationKey: sendMutationKey,
    mutationFn: (value: ChatSendVariables) => completeChatSend(client, value, (_, message) => notices.push(message))
  }).mutate(variables)
  const sends = () => client.getQueryData<ChatSend[]>(sendsKey) ?? []
  return { client, notices, start, sends }
}

test('continues from create to send without a view and refuses a parallel send', async (t) => {
  const server = serve(t)
  const { client, notices, start, sends } = setup(t)
  const variables = beginChatSend(client, null, 'Hello')!
  const done = start(variables)
  assert.equal(beginChatSend(client, null, 'Again'), null)

  await server.release('create')
  while (!server.requests.includes('POST /api/chat')) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(getDraft(client)?.conversationId, 'new')
  assert.equal(sends()[0].pending, true)
  assert.equal(sends()[0].clientMessageId, variables.clientMessageId)
  // A view that returns to the conversation, or still shows the new chat, cannot send again.
  assert.equal(beginChatSend(client, 'new', 'Again'), null)
  assert.equal(beginChatSend(client, null, 'Again'), null)

  await server.release('send')
  await done
  assert.deepEqual(sends(), [])
  assert.deepEqual(notices, [])
  const history = client.getQueryData<HistoryData>(historyKey('new'))
  assert.deepEqual(history?.pages[0].messages.map((message) => message.id), [variables.clientMessageId])
  assert.ok(beginChatSend(client, 'new', 'Next'))
})

test('does not open a conversation in a new chat chosen during creation', async (t) => {
  const server = serve(t)
  const { client, start } = setup(t)
  const done = start(beginChatSend(client, null, 'Hello')!)
  const draft = resetDraft(client)
  assert.ok(beginChatSend(client, null, 'Another chat'))
  await server.release('create')
  await server.release('send')
  await done
  assert.deepEqual(getDraft(client), draft)
})

for (const stage of ['create', 'send'] as const) {
  test(`reports a failed ${stage} without a view and restores the text once`, async (t) => {
    const server = serve(t, stage)
    const { client, notices, start, sends } = setup(t)
    const variables = beginChatSend(client, stage === 'send' ? 'new' : null, 'Hello')!
    if (stage === 'send') client.setQueryData<HistoryData>(historyKey('new'), { pages: [{ conversation, messages: [], nextCursor: null }], pageParams: [null] })
    const done = start(variables)
    await server.release(stage)
    await done
    assert.equal(notices.length, 1)
    assert.match(notices[0], /failed/)
    assert.equal(sends()[0].pending, false)
    assert.equal(takeRestoredText(client, variables.clientMessageId), 'Hello')
    assert.equal(takeRestoredText(client, variables.clientMessageId), null)
    assert.deepEqual(sends(), [])
    assert.equal(server.requests.includes('POST /api/chat'), stage === 'send')
  })

  test(`sends and restores nothing after sign out during ${stage}`, async (t) => {
    const server = serve(t)
    const { client, notices, start } = setup(t)
    const done = start(beginChatSend(client, null, 'Hello')!)
    if (stage === 'send') {
      await server.release('create')
      while (!server.requests.includes('POST /api/chat')) await new Promise((resolve) => setImmediate(resolve))
    } else {
      await new Promise((resolve) => setImmediate(resolve))
    }
    client.clear()
    const count = server.requests.length
    await server.release(stage)
    await done
    assert.equal(server.requests.length, count)
    assert.deepEqual(notices, [])
    assert.deepEqual(client.getQueryCache().getAll().filter((query) => query.queryKey[1] !== 'latest'), [])
  })
}
