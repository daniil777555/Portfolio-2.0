'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import LoadingScreen from '@/components/LoadingScreen'
import Notice from '@/components/Notice'
import { Toast, ToastViewport } from '@/components/Toast'
import ChatComposer from '@/components/chat/ChatComposer'
import ChatMessageList from '@/components/chat/ChatMessageList'
import { useChatDrawer } from '@/components/chat/ChatDrawerContext'
import type { ChatMessage, Conversation } from '@/components/types'
import { useSession } from '@/components/useSession'

function messageFromError(value: unknown): string {
  if (value && typeof value === 'object' && 'error' in value && typeof value.error === 'string') {
    return value.error
  }
  return 'Something went wrong. Please try again.'
}

async function readResponse<T>(response: Response): Promise<T> {
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(messageFromError(data))
  return data as T
}

export default function ChatPage() {
  const { user, loading } = useSession()
  const router = useRouter()
  const pathname = usePathname()
  const { open: drawerOpen, setOpen: setDrawerOpen, buttonRef: drawerButton } = useChatDrawer()
  const routeId = pathname.startsWith('/chat/') ? pathname.slice('/chat/'.length) : null
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [chatText, setChatText] = useState('')
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [listError, setListError] = useState('')
  const [notifications, setNotifications] = useState<{ id: number, variant: 'error' | 'success' | 'info', message: string, url?: string }[]>([])
  const nextNotificationId = useRef(0)
  const [pending, setPending] = useState<string[]>([])
  const [viewSelection, setViewSelection] = useState(0)
  const [optimisticMessages, setOptimisticMessages] = useState<{
    conversationId: string | null
    selection: number
    message: ChatMessage
    awaitingHistory: boolean
  }[]>([])
  const [creating, setCreating] = useState(false)
  const [exportingId, setExportingId] = useState<string | null>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)
  const activeId = useRef<string | null>(null)
  const selectionVersion = useRef(0)
  const historyVersion = useRef(0)
  const listVersion = useRef(0)
  const pendingIds = useRef(new Set<string>())
  const creatingVersion = useRef<number | null>(null)
  const mounted = useRef(false)

  const loadHistory = useCallback(async (id: string, selection: number) => {
    const request = ++historyVersion.current
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, { cache: 'no-store' })
      const data = await readResponse<{ conversation: Conversation, messages: ChatMessage[] }>(response)
      if (mounted.current && activeId.current === id && selectionVersion.current === selection && historyVersion.current === request) {
        setMessages(data.messages)
        setOptimisticMessages((current) => current.filter((item) => item.conversationId !== id || !item.awaitingHistory))
      }
    } catch (error) {
      if (mounted.current && activeId.current === id && selectionVersion.current === selection && historyVersion.current === request) {
        setHistoryError(error instanceof Error ? error.message : 'Could not load conversation history.')
      }
    } finally {
      if (mounted.current && activeId.current === id && selectionVersion.current === selection && historyVersion.current === request) {
        setHistoryLoading(false)
      }
    }
  }, [])

  const selectConversation = useCallback((id: string | null) => {
    const selection = ++selectionVersion.current
    setViewSelection(selection)
    ++historyVersion.current
    activeId.current = id
    setConversationId(id)
    setMessages([])
    setChatText('')
    setHistoryError('')
    setHistoryLoading(false)
    setCreating(false)
    setExportingId(null)
    setDrawerOpen(false)
    if (id) void loadHistory(id, selection)
  }, [loadHistory, setDrawerOpen])

  const loadConversations = useCallback(() => {
    const request = ++listVersion.current
    return fetch('/api/conversations', { cache: 'no-store' })
      .then((response) => readResponse<{ conversations: Conversation[] }>(response))
      .then((data) => {
        if (!mounted.current || request !== listVersion.current) return
        setConversations(data.conversations)
        setListError('')
      })
      .catch((error: unknown) => {
        if (mounted.current && request === listVersion.current) {
          setListError(error instanceof Error ? error.message : 'Could not load conversations.')
        }
      })
  }, [])

  useEffect(() => {
    const listCounter = listVersion
    const historyCounter = historyVersion
    mounted.current = true
    if (user) void loadConversations()
    return () => {
      mounted.current = false
      activeId.current = null
      ++listCounter.current
      ++historyCounter.current
    }
  }, [loadConversations, user])

  useEffect(() => {
    if (user && activeId.current !== routeId) selectConversation(routeId)
  }, [routeId, selectConversation, user])

  function notify(variant: 'error' | 'success' | 'info', message: string, url?: string) {
    const id = nextNotificationId.current++
    setNotifications((current) => [...current, { id, variant, message, url }])
  }

  useEffect(() => {
    if (!drawerOpen) return
    drawerClose.current?.focus()
    const desktop = window.matchMedia('(min-width: 651px)')
    function onViewportChange(event: MediaQueryListEvent) {
      if (event.matches) setDrawerOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDrawerOpen(false)
        drawerButton.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    desktop.addEventListener('change', onViewportChange)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      desktop.removeEventListener('change', onViewportChange)
    }
  }, [drawerOpen, drawerButton, setDrawerOpen])

  function navigateConversation(id: string | null) {
    setDrawerOpen(false)
    drawerButton.current?.focus()
    if (activeId.current !== id) selectConversation(id)
    router.push(id ? `/chat/${encodeURIComponent(id)}` : '/chat')
  }

  function changeChatText(value: string) {
    // Typing in a new chat must not be displaced by the initial list request.
    if (activeId.current === null) ++selectionVersion.current
    setChatText(value)
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = chatText.trim()
    const selection = selectionVersion.current
    let id = activeId.current
    if (!text || historyLoading || historyError || (id ? pendingIds.current.has(id) : creatingVersion.current === selection)) return

    const clientMessageId = crypto.randomUUID()
    setViewSelection(selection)
    setOptimisticMessages((current) => [...current, {
      conversationId: id,
      selection,
      message: { id: clientMessageId, role: 'user', content: text, includeInContext: true, createdAt: new Date().toISOString() },
      awaitingHistory: false
    }])
    setChatText('')
    if (!id) {
      creatingVersion.current = selection
      setCreating(true)
      try {
        const response = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: text.replace(/\s+/g, ' ').slice(0, 80) })
        })
        const data = await readResponse<{ conversation: Conversation }>(response)
        id = data.conversation.id
        if (!mounted.current) return
        setOptimisticMessages((current) => current.map((item) => item.message.id === clientMessageId ? { ...item, conversationId: id } : item))
        ++listVersion.current
        setConversations((current) => [data.conversation, ...current.filter((item) => item.id !== data.conversation.id)])
        if (selectionVersion.current === selection && activeId.current === null) {
          activeId.current = id
          setConversationId(id)
          router.push(`/chat/${encodeURIComponent(id)}`)
        }
      } catch (error) {
        if (mounted.current) setOptimisticMessages((current) => current.filter((item) => item.message.id !== clientMessageId))
        if (mounted.current && selectionVersion.current === selection && activeId.current === null) {
          setChatText(text)
          notify('error', error instanceof Error ? error.message : 'Could not create conversation.')
        }
        return
      } finally {
        if (creatingVersion.current === selection) creatingVersion.current = null
        if (mounted.current && selectionVersion.current === selection) setCreating(false)
      }
    }

    const sendId = id
    pendingIds.current.add(sendId)
    setPending((current) => [...current, sendId])
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: sendId, message: text, clientMessageId })
      })
      const data = await readResponse<{ conversationId: string, reply: string, userMessageId: string, assistantMessageId: string }>(response)
      if (data.conversationId !== sendId) throw new Error('The reply belongs to a different conversation.')
      if (data.userMessageId !== clientMessageId) throw new Error('The reply refers to a different message.')
    } catch (error) {
      if (mounted.current) {
        const message = error instanceof Error ? error.message : 'The request failed.'
        notify('error', `${message} Check the restored history before resending.`)
        if (activeId.current === sendId && selectionVersion.current === selection) setChatText(text)
      }
    } finally {
      if (mounted.current) {
        setOptimisticMessages((current) => current.map((item) => item.message.id === clientMessageId ? { ...item, awaitingHistory: true } : item))
        if (activeId.current === sendId) await loadHistory(sendId, selectionVersion.current)
        if (mounted.current) {
          setPending((current) => current.filter((item) => item !== sendId))
          void loadConversations()
        }
      }
      pendingIds.current.delete(sendId)
    }
  }

  async function exportMessage(messageId: string) {
    const selection = selectionVersion.current
    if (exportingId) return
    setExportingId(messageId)
    try {
      const response = await fetch('/api/docs/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId })
      })
      const data = await readResponse<{ documentUrl: string }>(response)
      const url = new URL(data.documentUrl)
      if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') throw new Error('Invalid Google Docs link.')
      if (mounted.current && selectionVersion.current === selection) notify('success', 'Export complete.', url.href)
    } catch (error) {
      if (mounted.current && selectionVersion.current === selection && conversationId) {
        notify('error', error instanceof Error ? error.message : 'Export failed.')
      }
    } finally {
      if (mounted.current && selectionVersion.current === selection) setExportingId(null)
    }
  }

  if (loading || !user) return <LoadingScreen />

  const sending = conversationId ? pending.includes(conversationId) : creating
  const notification = notifications[0]
  const visibleOptimistic = optimisticMessages.filter((item) =>
    item.conversationId === conversationId &&
    (conversationId !== null || item.selection === viewSelection) &&
    !messages.some((message) => message.id === item.message.id)
  )
  const visibleMessages = [...messages, ...visibleOptimistic.map((item) => item.message)]
  const routeMatches = routeId === conversationId ||
    (routeId === null && conversationId !== null && optimisticMessages.some((item) => item.conversationId === conversationId && item.selection === viewSelection))

  return (
    <section className="workspace-content">
      {drawerOpen && <button type="button" className="drawer-backdrop" aria-label="Close conversations" onClick={() => { setDrawerOpen(false); drawerButton.current?.focus() }} />}
      <aside id="conversation-drawer" className={`conversations ${drawerOpen ? 'drawer-open' : ''}`} aria-label="Conversations" onKeyDown={(event) => {
        if (!drawerOpen || event.key !== 'Tab') return
        const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]'))
        if (event.shiftKey && document.activeElement === elements[0]) {
          event.preventDefault()
          elements.at(-1)?.focus()
        } else if (!event.shiftKey && document.activeElement === elements.at(-1)) {
          event.preventDefault()
          elements[0]?.focus()
        }
      }}>
        <div className="conversations-heading">
          <strong>CONVERSATIONS</strong>
          <button ref={drawerClose} type="button" className="drawer-close" aria-label="Close conversations" onClick={() => { setDrawerOpen(false); drawerButton.current?.focus() }}>×</button>
          <button type="button" className="new-chat-button" onClick={() => navigateConversation(null)}>＋ New chat</button>
        </div>
        {listError && <div role="alert" className="list-error">{listError} <button type="button" onClick={() => void loadConversations()}>Retry</button></div>}
        <nav className="conversation-list" aria-label="Conversation list">
          {conversations.map((conversation) => (
            <Link href={`/chat/${encodeURIComponent(conversation.id)}`} prefetch={false} key={conversation.id} className={conversation.id === conversationId ? 'selected' : ''} aria-current={conversation.id === conversationId ? 'page' : undefined} onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              navigateConversation(conversation.id)
            }}>
              {conversation.title}
            </Link>
          ))}
        </nav>
      </aside>
      <section className="chat-card" aria-label="CV writing chat">
        <div className="notices">
          {historyError && <Notice variant="error" role="alert">{historyError} <button type="button" onClick={() => conversationId && void loadHistory(conversationId, selectionVersion.current)}>Retry history</button></Notice>}
        </div>
        <ToastViewport>
          {notification && <Toast key={notification.id} variant={notification.variant} duration={notification.url ? undefined : 5000} onDismiss={() => setNotifications((current) => current.filter((item) => item.id !== notification.id))}>
            {notification.message} {notification.url && <a href={notification.url} target="_blank" rel="noreferrer">Open Google Doc ↗</a>}
          </Toast>}
        </ToastViewport>
        {!routeMatches || ((historyLoading || historyError) && visibleMessages.length === 0) ? <div className="history-loading" role="status">{historyError ? 'Conversation history is unavailable.' : 'Loading conversation...'}</div> : (
          <ChatMessageList messages={visibleMessages} firstName={user.name.split(' ')[0]} sending={sending} onSuggestion={changeChatText} onExport={exportMessage} exportingId={exportingId} />
        )}
        <ChatComposer value={chatText} onChange={changeChatText} onSubmit={sendMessage} disabled={routeId !== conversationId || sending || historyLoading || !!historyError} />
      </section>
      <style jsx>{`
        .workspace-content {
          position: relative;
          min-height: 0;
          flex: 1;
          display: flex;
          overflow: hidden;
        }

        .drawer-close, .drawer-backdrop {
          display: none;
        }

        .conversations {
          width: 230px;
          flex: 0 0 230px;
          min-height: 0;
          display: flex;
          flex-direction: column;
          border-right: 1px solid #edf0e9;
          background: #fffefa;
        }

        .conversations-heading {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 14px;
          color: #5e6f63;
          font-size: 12px;
        }

        .new-chat-button {
          padding: 8px;
          border: 1px solid #dfe5dd;
          border-radius: 7px;
          background: #fffefa;
          color: #50665a;
          cursor: pointer;
        }

        .conversation-list {
          min-height: 0;
          overflow-y: auto;
          padding: 0 8px 8px;
        }

        .conversation-list :global(a) {
          display: block;
          width: 100%;
          overflow: hidden;
          padding: 10px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: #50665a;
          text-align: left;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: pointer;
        }

        .conversation-list :global(a:hover), .conversation-list :global(a.selected) {
          background: #edf4ed;
          color: var(--green);
        }

        .list-error {
          padding: 8px;
          color: var(--red);
          font-size: 12px;
        }

        .chat-card {
          min-width: 0;
          min-height: 0;
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          background: var(--paper);
        }

        .notices {
          flex: 0 0 auto;
          max-height: 30%;
          overflow-y: auto;
        }

        .history-loading {
          min-height: 0;
          flex: 1;
          padding: 24px;
          color: #5e6f63;
          font-size: 12px;
        }

        @media (max-width: 650px) {
          .drawer-backdrop {
            position: fixed;
            inset: 0;
            z-index: 20;
            display: block;
            border: 0;
            background: rgb(23 39 31 / 30%);
          }

          .conversations {
            position: fixed;
            z-index: 21;
            top: 0;
            left: 0;
            bottom: 0;
            width: min(320px, 85vw);
            max-height: none;
            border: 0;
            box-shadow: 10px 0 35px rgb(23 39 31 / 12%);
            transform: translateX(-100%);
            visibility: hidden;
            transition: transform .25s ease, visibility 0s linear .25s;
          }

          .conversations.drawer-open {
            transform: translateX(0);
            visibility: visible;
            transition: transform .25s ease;
          }

          .conversations-heading {
            padding: 18px 14px;
          }

          .drawer-close {
            display: block;
            margin-left: auto;
            border: 0;
            background: transparent;
            font-size: 24px;
            cursor: pointer;
          }

          .new-chat-button {
            flex-basis: 100%;
            text-align: left;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .conversations {
            transition: none;
          }
        }
      `}</style>
    </section>
  )
}
