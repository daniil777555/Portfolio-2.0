import assert from 'node:assert/strict'
import test from 'node:test'
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'
import type { FileRecord } from '../components/types'
import { fetchForUser } from '../lib/client-request'
import {
  createInstruction,
  deleteMaterial,
  fileContentQueryOptions,
  materialsQueryOptions,
  mergeMaterials,
  saveMarkdown,
  uploadMaterial
} from '../lib/materials'

function material(id: string): FileRecord {
  return {
    id,
    originalName: `${id}.md`,
    kind: 'source',
    editable: true,
    original: { mode: 'none', contentType: null, url: null }
  }
}

function replaceFetch(t: test.TestContext, handler: (url: string) => Response | Promise<Response>) {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    calls.push(String(input))
    return handler(String(input))
  })
  return calls
}

function observeList(t: test.TestContext) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const observer = new InfiniteQueryObserver(client, materialsQueryOptions)
  const unsubscribe = observer.subscribe(() => {})
  t.after(() => {
    unsubscribe()
    client.clear()
  })
  return observer
}

test('loads pages only on request and retries a failed page with the same cursor', async (t) => {
  const first = Array.from({ length: 10 }, (_, index) => material(`first-${index}`))
  let failures = 1
  const calls = replaceFetch(t, (url) => {
    if (url === '/api/files') return Response.json({ files: first, nextCursor: 'a+b' })
    if (failures-- > 0) return Response.json({ error: 'Try later.' }, { status: 500 })
    return Response.json({ files: [material('last')], nextCursor: null })
  })
  const observer = observeList(t)

  await observer.refetch({ cancelRefetch: false })
  const initial = observer.getCurrentResult()
  assert.equal(initial.data?.pages[0].files.length, 10)
  assert.equal(initial.hasNextPage, true)
  assert.deepEqual(calls, ['/api/files'])

  const failed = await observer.fetchNextPage()
  assert.equal(failed.isFetchNextPageError, true)
  assert.equal(failed.error?.message, 'Try later.')
  assert.equal(failed.data?.pages.length, 1)
  assert.equal(failed.hasNextPage, true)
  assert.equal(calls.length, 2)

  const retried = await observer.fetchNextPage()
  assert.equal(retried.data?.pages.length, 2)
  assert.equal(retried.hasNextPage, false)
  assert.deepEqual(calls.slice(1), ['/api/files?cursor=a%2Bb', '/api/files?cursor=a%2Bb'])
})

test('reports an invalid list response instead of showing an empty list', async (t) => {
  replaceFetch(t, () => new Response('not JSON'))
  const observer = observeList(t)

  const result = await observer.refetch({ cancelRefetch: false })

  assert.equal(result.isLoadingError, true)
  assert.equal(result.error?.message, 'Could not load your files.')
})

test('network errors are readable without exposing technical details, and cancellations stay cancellations', async (t) => {
  const failure = new TypeError('internal network detail')
  t.mock.method(globalThis, 'fetch', async () => { throw failure })
  t.mock.method(console, 'error', () => {})

  await assert.rejects(fetchForUser('/api/files'), {
    message: 'Could not connect. Check your internet connection and try again.'
  })

  const controller = new AbortController()
  controller.abort()
  await assert.rejects(fetchForUser('/api/files', { signal: controller.signal }), (error) => error === failure)
})

test('material preview preserves cancellation while reading the response body', async (t) => {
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
  const client = new QueryClient()
  t.after(() => client.clear())
  const options = fileContentQueryOptions('one')
  const queryFn = options.queryFn
  assert.equal(typeof queryFn, 'function')
  if (typeof queryFn !== 'function') throw new Error('Missing material query function')

  const pending = Promise.resolve(queryFn({ client, queryKey: options.queryKey, signal: controller.signal, meta: undefined }))
  await started
  controller.abort()
  await assert.rejects(pending, (error) => error === aborted)
  assert.equal(log.mock.callCount(), 0)
})

test('merges late pages without duplicating added files or restoring deleted ones', () => {
  const pages = [
    { files: [material('added'), material('kept'), material('deleted')], nextCursor: 'next' },
    { files: [material('kept'), material('older')], nextCursor: null }
  ]
  const merged = mergeMaterials([material('added')], pages, new Set(['deleted']))

  assert.deepEqual(merged.map((file) => file.id), ['added', 'kept', 'older'])
})

test('a newer content request does not join an obsolete one', async (t) => {
  const responses: ((response: Response) => void)[] = []
  replaceFetch(t, () => new Promise<Response>((resolve) => { responses.push(resolve) }))
  const client = new QueryClient()
  t.after(() => client.clear())

  const obsolete = client.fetchQuery(fileContentQueryOptions('one'))
  const current = client.fetchQuery(fileContentQueryOptions('one'))
  assert.equal(responses.length, 2)
  responses[1](Response.json({ markdown: 'new' }))
  responses[0](Response.json({ markdown: 'old' }))

  assert.equal(await current, 'new')
  assert.equal(await obsolete, 'old')
})

test('preview and mutations reject HTTP errors and invalid success responses', async (t) => {
  let response = () => Response.json({ error: 'Denied.' }, { status: 403 })
  replaceFetch(t, () => response())
  const client = new QueryClient()
  t.after(() => client.clear())
  const requests = [
    () => client.fetchQuery(fileContentQueryOptions('one')),
    () => uploadMaterial({ file: new File(['text'], 'one.md'), kind: 'source' }),
    () => createInstruction('Be brief.'),
    () => saveMarkdown({ id: 'one', markdown: 'text' }),
    () => deleteMaterial('one')
  ]

  for (const request of requests) await assert.rejects(request, /Denied\./)
  response = () => new Response('not JSON')
  for (const request of requests) await assert.rejects(request)
})
