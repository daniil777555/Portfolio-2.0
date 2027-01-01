import assert from 'node:assert/strict'
import test from 'node:test'
import { openInNewTab } from '../lib/open-in-new-tab'

const documentUrl = new URL('https://docs.google.com/document/d/test-document/edit')

test('opens a link in a separate tab without an opener', (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let opened = 0
  let destination = ''
  const tab = {
    opener: {},
    location: {
      replace(url: string) {
        assert.equal(tab.opener, null)
        destination = url
      }
    }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      open(url: string, target: string) {
        assert.equal(url, 'about:blank')
        assert.equal(target, '_blank')
        opened++
        return tab
      }
    }
  })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  assert.equal(openInNewTab(documentUrl), tab)
  assert.equal(opened, 1)
  assert.equal(destination, documentUrl.href)
})

test('reports a blocked tab and rejects unsafe protocols', (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let attempts = 0
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { open: () => { attempts++; return null } }
  })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  assert.equal(openInNewTab(documentUrl), null)
  assert.equal(openInNewTab(new URL('javascript:alert(1)')), null)
  assert.equal(attempts, 1)
})

test('closes the tab and reports a navigation failure', (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let closed = false
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      open: () => ({
        opener: {},
        location: { replace: () => { throw new Error('navigation failed') } },
        close: () => { closed = true }
      })
    }
  })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })

  assert.equal(openInNewTab(documentUrl), null)
  assert.equal(closed, true)
})
