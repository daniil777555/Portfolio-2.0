import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import type { ComponentType, PropsWithChildren } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NotificationProvider, useNotification } from '../components/NotificationContext'

function NotificationConsumer() {
  const notify = useNotification()
  assert.equal(typeof notify, 'function')
  return createElement('span', null, 'Consumer')
}

test('useNotification requires a provider', () => {
  assert.throws(
    () => renderToStaticMarkup(createElement(NotificationConsumer)),
    /useNotification must be used within NotificationProvider/
  )
})

test('a provider supplies notifications to its descendants', () => {
  const Provider = NotificationProvider as ComponentType<PropsWithChildren>
  const html = renderToStaticMarkup(createElement(Provider, null, createElement(NotificationConsumer)))

  assert.match(html, /<span>Consumer<\/span>/)
  assert.match(html, /aria-label="Notifications"/)
})
