import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ChatMarkdown from '../components/chat/ChatMarkdown'

test('renders Markdown and GFM tables as HTML', () => {
  const markdown = '# Experience\n\n**Engineer**\n\n- Built systems\n\n| Skill | Level |\n| --- | --- |\n| TypeScript | Senior |'
  const html = renderToStaticMarkup(createElement(ChatMarkdown, null, markdown))
  assert.match(html, /<h1>Experience<\/h1>/)
  assert.match(html, /<strong>Engineer<\/strong>/)
  assert.match(html, /<li>Built systems<\/li>/)
  assert.match(html, /<table>/)
  assert.match(html, /<td>TypeScript<\/td>/)
})

test('does not render raw HTML, unsafe URLs or remote images', () => {
  const markdown = '<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n![private](https://example.invalid/image.png)'
  const html = renderToStaticMarkup(createElement(ChatMarkdown, null, markdown))
  assert.doesNotMatch(html, /<script|javascript:|<img|https:\/\/example\.invalid/)
  assert.match(html, /private/)
})
