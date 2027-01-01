import assert from 'node:assert/strict'
import test from 'node:test'
import { openInNewTab } from '../lib/open-in-new-tab'

function replaceWindow(t: test.TestContext, descriptor: PropertyDescriptor) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, ...descriptor })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
}

test('opens HTTP URLs with the opener cleared before navigation', (t) => {
  const url = new URL('http://example.test/path?query=value#section')
  let destination = ''
  const tab = {
    opener: {},
    location: {
      replace(value: string) {
        assert.equal(tab.opener, null)
        destination = value
      }
    }
  }
  replaceWindow(t, {
    value: {
      open(address: string, target: string) {
        assert.equal(address, 'about:blank')
        assert.equal(target, '_blank')
        return tab
      }
    }
  })

  assert.equal(openInNewTab(url), tab)
  assert.equal(destination, url.href)
})

test('rejects non-web protocols without accessing window', (t) => {
  replaceWindow(t, { get: () => { throw new Error('window was accessed') } })

  for (const url of ['mailto:test@example.test', 'file:///tmp/test', 'data:text/plain,test']) {
    assert.equal(openInNewTab(new URL(url)), null)
  }
})

test('reports an exception while opening a tab', (t) => {
  replaceWindow(t, { value: { open: () => { throw new Error('popup error') } } })

  assert.equal(openInNewTab(new URL('https://example.test/')), null)
})

test('closes the tab if clearing its opener fails', (t) => {
  let closed = 0
  let navigated = false
  replaceWindow(t, {
    value: {
      open: () => ({
        set opener(_value: unknown) { throw new Error('opener error') },
        location: { replace: () => { navigated = true } },
        close: () => { closed++ }
      })
    }
  })

  assert.equal(openInNewTab(new URL('https://example.test/')), null)
  assert.equal(closed, 1)
  assert.equal(navigated, false)
})
