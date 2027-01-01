import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ExportDocumentDialog from '../components/chat/ExportDocumentDialog'
import { exportMessageToDocs, fetchHistoryPage, retainExportSelection } from '../lib/chat'

test('discards selection on session loss or route change, even after returning', () => {
  const selection = { userEmail: 'user@example.test', pathname: '/chat/one', messageId: 'message' }
  assert.equal(retainExportSelection(selection, selection.userEmail, selection.pathname), selection)

  const signedOut = retainExportSelection(selection, null, selection.pathname)
  assert.equal(signedOut, null)
  assert.equal(retainExportSelection(signedOut, selection.userEmail, selection.pathname), null)
  assert.equal(retainExportSelection(selection, 'other@example.test', selection.pathname), null)

  const navigated = retainExportSelection(selection, selection.userEmail, '/chat/two')
  assert.equal(navigated, null)
  assert.equal(retainExportSelection(navigated, selection.userEmail, selection.pathname), null)
})

test('exports legacy and selected documents with the appropriate request bodies', async (t) => {
  const bodies: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json({ documentUrl: 'https://docs.google.com/document/d/example/edit' })
  })

  await exportMessageToDocs('legacy')
  await exportMessageToDocs('multiple', 0)
  await exportMessageToDocs('multiple', 2)

  assert.deepEqual(bodies, [
    { messageId: 'legacy' },
    { messageId: 'multiple', documentIndex: 0 },
    { messageId: 'multiple', documentIndex: 2 }
  ])
})

test('validates structured export options while retaining legacy history', async (t) => {
  const options = [
    { index: 0, type: 'CV' },
    { index: 1, type: 'CV' },
    { index: 2, type: 'Other' }
  ]
  const legacy = { id: 'legacy', role: 'assistant', content: 'text', includeInContext: true, createdAt: 'now' }
  let exportOptions: unknown = options
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    conversation: { id: 'c', title: 'Chat', updatedAt: 'now' },
    messages: [legacy, { ...legacy, id: 'structured', exportOptions }],
    nextCursor: null
  }))

  const page = await fetchHistoryPage('c', null)
  assert.equal(page.messages[0].exportOptions, undefined)
  assert.deepEqual(page.messages[1].exportOptions, options)

  for (const invalid of [null, [], [{ index: 1, type: 'CV' }], [{ index: 0, type: 'Unknown' }]]) {
    exportOptions = invalid
    await assert.rejects(fetchHistoryPage('c', null), /Could not load this content/)
  }
})

test('labels repeated document types distinctly and includes Other as a choice', () => {
  const html = renderToStaticMarkup(createElement(ExportDocumentDialog, {
    format: 'docs',
    options: [
      { index: 0, type: 'CV' },
      { index: 1, type: 'CoverLetter' },
      { index: 2, type: 'CV' },
      { index: 3, type: 'Other' }
    ],
    onClose: () => {},
    onSelect: () => {}
  }))

  assert.match(html, /CV — document 1/)
  assert.match(html, /Cover letter — document 2/)
  assert.match(html, /CV — document 3/)
  assert.match(html, /Other — document 4/)
  assert.match(html, /aria-labelledby=/)
})
