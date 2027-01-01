'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import LoadingScreen from '@/components/LoadingScreen'
import Notice from '@/components/Notice'
import { useNotification } from '@/components/NotificationContext'
import ChatComposer from '@/components/chat/ChatComposer'
import ChatMessageList from '@/components/chat/ChatMessageList'
import ExportDocumentDialog from '@/components/chat/ExportDocumentDialog'
import { useChatDrawer } from '@/components/chat/ChatDrawerContext'
import type { ChatMessage, ExportOption } from '@/components/types'
import { useSession } from '@/components/useSession'
import {
  captureChatSession,
  conversationsKey,
  conversationsQueryOptions,
  exportMessageToDocs,
  exportMessageToPdf,
  flattenConversations,
  flattenMessages,
  historyKey,
  historyQueryOptions,
  retainExportSelection,
  syncConversations,
  syncErrorKey
} from '@/lib/chat'
import {
  beginChatSend,
  belongsToChat,
  clearSettledSends,
  completeChatSend,
  draftKey,
  getDraft,
  refreshSentHistory,
  resetDraft,
  sendMutationKey,
  sendsKey,
  takeRestoredText,
  type ChatDraft,
  type ChatSend,
  type ChatSendVariables
} from '@/lib/chat-send'
import { openInNewTab } from '@/lib/open-in-new-tab'

export default function ChatPage() {
  const { user, loading } = useSession()
  const router = useRouter()
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const { open: drawerOpen, setOpen: setDrawerOpen, buttonRef: drawerButton } = useChatDrawer()
  const notify = useNotification()
  const routeId = pathname.startsWith('/chat/') ? pathname.slice('/chat/'.length) : null
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [chatText, setChatText] = useState('')
  const [composerHeight, setComposerHeight] = useState(0)
  const [adoptedId, setAdoptedId] = useState<string | null>(null)
  const [listKey, setListKey] = useState(0)
  const [exportingId, setExportingId] = useState<string | null>(null)
  const [exportSelection, setExportSelection] = useState<{ messageId: string, options: ExportOption[], conversationId: string, userEmail: string, pathname: string, format: 'docs' | 'pdf' } | null>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)
  const conversationList = useRef<HTMLElement>(null)
  const activeId = useRef<string | null>(null)
  const selectionVersion = useRef(0)
  const mounted = useRef(false)

  const list = useInfiniteQuery({ ...conversationsQueryOptions, enabled: !!user })
  const history = useInfiniteQuery({
    ...historyQueryOptions(conversationId ?? ''),
    enabled: !!user && !!conversationId
  })
  // The mutation carries on after this view unmounts.
  const { mutate: runSend } = useMutation({
    mutationKey: sendMutationKey,
    mutationFn: (variables: ChatSendVariables) => completeChatSend(queryClient, variables, notify)
  })
  const { data: sends } = useQuery<ChatSend[]>({ queryKey: sendsKey, queryFn: skipToken, gcTime: Infinity })
  const { data: draft } = useQuery<ChatDraft>({ queryKey: draftKey, queryFn: skipToken, gcTime: Infinity })
  const { mutateAsync: exportRequest } = useMutation({
    mutationFn: ({ messageId, documentIndex }: { messageId: string, documentIndex?: number }) =>
      exportMessageToDocs(messageId, documentIndex)
  })
  const { mutateAsync: exportPdfRequest } = useMutation({
    mutationFn: ({ messageId, documentIndex }: { messageId: string, documentIndex?: number }) =>
      exportMessageToPdf(messageId, documentIndex)
  })
  const conversations = useMemo(() => flattenConversations(list.data?.pages ?? []), [list.data])
  const messages = useMemo(() => flattenMessages(history.data?.pages ?? []), [history.data])

  const { data: historySyncError } = useQuery<string | null>({
    queryKey: syncErrorKey(historyKey(conversationId ?? '')),
    queryFn: skipToken
  })
  const { data: listSyncError } = useQuery<string | null>({
    queryKey: syncErrorKey(conversationsKey),
    queryFn: skipToken
  })

  // The refresh itself also runs after this view is gone, as long as the session is the same.
  const refreshHistory = useCallback(async (id: string) => {
    await refreshSentHistory(queryClient, id, captureChatSession(queryClient))
  }, [queryClient])

  const refreshConversations = useCallback(async () => {
    await syncConversations(queryClient, captureChatSession(queryClient))
  }, [queryClient])

  const selectConversation = useCallback((id: string | null) => {
    const selection = ++selectionVersion.current
    setListKey(selection)
    // Another choice of chat means a creation still in flight must not take over the view.
    resetDraft(queryClient)
    setAdoptedId(null)
    activeId.current = id
    setConversationId(id)
    setChatText('')
    setExportingId(null)
    setExportSelection(null)
    setDrawerOpen(false)
    // Cached history stays visible while newer messages are fetched.
    if (id && queryClient.getQueryData(historyKey(id)) !== undefined) {
      queueMicrotask(() => {
        if (mounted.current && activeId.current === id && selectionVersion.current === selection) void refreshHistory(id)
      })
    }
  }, [queryClient, refreshHistory, setDrawerOpen])

  useEffect(() => {
    let active = true
    mounted.current = true
    // A list cached by an earlier visit is shown at once and then brought up to date.
    if (user && queryClient.getQueryData(conversationsKey) !== undefined) {
      queueMicrotask(() => {
        if (active) void refreshConversations()
      })
    }
    return () => {
      active = false
      mounted.current = false
      activeId.current = null
    }
  }, [queryClient, refreshConversations, user])

  useEffect(() => {
    if (user && activeId.current !== routeId) selectConversation(routeId)
  }, [routeId, selectConversation, user])

  // Opens the conversation created for the new-chat view, also after a visit to another page.
  useEffect(() => {
    const id = draft?.conversationId
    if (!user || routeId !== null || !id) return
    queueMicrotask(() => {
      if (!mounted.current || activeId.current !== null || getDraft(queryClient)?.conversationId !== id) return
      activeId.current = id
      setConversationId(id)
      setAdoptedId(id)
      resetDraft(queryClient)
      router.push(`/chat/${encodeURIComponent(id)}`)
    })
  }, [draft?.conversationId, queryClient, routeId, router, user])

  const shownId = conversationId ?? (routeId === null ? draft?.conversationId ?? null : null)
  const viewSends = (sends ?? []).filter((send) => belongsToChat(send, shownId, draft?.id))
  const restorableId = viewSends.find((send) => send.restore)?.clientMessageId

  useEffect(() => {
    if (!restorableId || routeId !== conversationId) return
    queueMicrotask(() => {
      if (!mounted.current) return
      const text = takeRestoredText(queryClient, restorableId)
      if (text !== null) setChatText((current) => current || text)
    })
  }, [conversationId, queryClient, restorableId, routeId])

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list
  const loadMoreConversations = useCallback(() => {
    const nav = conversationList.current
    if (!nav?.clientHeight || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return
    // This is also true while the rows do not fill the list, so no scrolling is needed then.
    if (nav.scrollHeight - nav.scrollTop - nav.clientHeight <= 80) void fetchNextPage({ cancelRefetch: false })
  }, [fetchNextPage, hasNextPage, isFetchNextPageError, isFetchingNextPage])

  useEffect(() => {
    const nav = conversationList.current
    if (!nav) return
    const observer = new ResizeObserver(loadMoreConversations)
    observer.observe(nav)
    loadMoreConversations()
    return () => observer.disconnect()
  }, [conversations.length, loadMoreConversations, loading])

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

  const historyLoading = !!conversationId && history.data === undefined && !history.isError
  const historyError = conversationId && history.data === undefined && history.error
    ? history.error.message
    : conversationId ? historySyncError ?? '' : ''
  const listError = list.data === undefined && list.error ? list.error.message : listSyncError ?? ''

  function retryHistory() {
    const id = conversationId
    if (!id) return
    if (history.data !== undefined) void refreshHistory(id)
    else void history.refetch().then((result) => {
      if (mounted.current && result.isSuccess) clearSettledSends(queryClient, id)
    })
  }

  function sendMessage(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = chatText.trim()
    if (!text || historyLoading || historyError) return
    const variables = beginChatSend(queryClient, activeId.current, text)
    if (!variables) return
    setChatText('')
    runSend(variables)
  }

  function chooseExport(message: ChatMessage, format: 'docs' | 'pdf') {
    if (exportingId || !conversationId || !user) return
    const options = message.exportOptions
    if (options && options.length > 1) {
      setExportSelection({ messageId: message.id, options, conversationId, userEmail: user.email, pathname, format })
      return
    }
    void exportMessage(message.id, format)
  }

  async function exportMessage(messageId: string, format: 'docs' | 'pdf', documentIndex?: number) {
    const selection = selectionVersion.current
    if (exportingId) return
    const sameSession = captureChatSession(queryClient)
    setExportingId(messageId)
    try {
      if (format === 'pdf') {
        const pdf = await exportPdfRequest({ messageId, documentIndex })
        if (!mounted.current || selectionVersion.current !== selection || !sameSession()) return
        const url = URL.createObjectURL(pdf)
        const link = document.createElement('a')
        link.href = url
        link.download = 'CVai.pdf'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        notify('success', 'PDF is ready.')
        return
      }
      const url = await exportRequest({ messageId, documentIndex })
      notify('success', 'Export complete.')
      window.setTimeout(() => {
        if (!openInNewTab(url)) {
          notify('error', 'The document was exported, but the new tab could not be opened. Allow pop-ups and find the document in Google Drive.')
        }
      }, 1000)
    } catch (error) {
      if (mounted.current && selectionVersion.current === selection && conversationId) {
        notify('error', error instanceof Error ? error.message : 'Export failed.')
      }
    } finally {
      if (mounted.current && selectionVersion.current === selection) setExportingId(null)
    }
  }

  // Reset during the same render that loses the session or route, before a later return can reopen it.
  const currentSelection = retainExportSelection(exportSelection, user?.email ?? null, pathname)
  if (exportSelection !== currentSelection) setExportSelection(currentSelection)

  if (loading || !user) return <LoadingScreen />

  const sending = viewSends.some((send) => send.pending)
  const visibleOptimistic: ChatMessage[] = viewSends
    .filter((send) => !send.hidden && !messages.some((message) => message.id === send.clientMessageId))
    .map((send) => ({ id: send.clientMessageId, role: 'user', content: send.text, includeInContext: true, createdAt: send.createdAt }))
  const visibleMessages = [...messages, ...visibleOptimistic]
  const routeMatches = routeId === conversationId || (routeId === null && conversationId !== null && conversationId === adoptedId)
  const selection = routeMatches && currentSelection?.conversationId === conversationId
    ? currentSelection
    : null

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
        {listError && <div role="alert" className="list-error">{listError} <button type="button" onClick={() => void refreshConversations()}>Retry</button></div>}
        <nav ref={conversationList} className="conversation-list" aria-label="Conversation list" onScroll={loadMoreConversations}>
          {conversations.map((conversation) => (
            <Link href={`/chat/${encodeURIComponent(conversation.id)}`} prefetch={false} key={conversation.id} className={conversation.id === conversationId ? 'selected' : ''} aria-current={conversation.id === conversationId ? 'page' : undefined} onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              navigateConversation(conversation.id)
            }}>
              {conversation.title}
            </Link>
          ))}
          {list.isPending && <div role="status" className="list-status">Loading conversations...</div>}
          {list.isFetchingNextPage && <div role="status" className="list-status">Loading more conversations...</div>}
          {list.isFetchNextPageError && !list.isFetchingNextPage && (
            <div role="alert" className="list-error">
              {list.error.message} <button type="button" onClick={() => void list.fetchNextPage({ cancelRefetch: false })}>Retry loading more</button>
            </div>
          )}
        </nav>
      </aside>
      <section className="chat-card" aria-label="CV writing chat">
        <div className="notices">
          {historyError && <Notice variant="error" role="alert">{historyError} <button type="button" onClick={retryHistory}>Retry history</button></Notice>}
        </div>
        {!routeMatches || ((historyLoading || historyError) && visibleMessages.length === 0) ? <div className="history-loading" role="status">{historyError ? 'Conversation history is unavailable.' : 'Loading conversation...'}</div> : (
          <ChatMessageList
            key={listKey}
            messages={visibleMessages}
            firstName={user.name.split(' ')[0]}
            sending={sending}
            onSuggestion={setChatText}
            onExport={(message) => chooseExport(message, 'docs')}
            onExportPdf={(message) => chooseExport(message, 'pdf')}
            exportingId={exportingId}
            pinnedMessageId={selection?.messageId ?? null}
            hasOlder={history.hasNextPage}
            loadingOlder={history.isFetchingNextPage}
            olderError={history.isFetchNextPageError ? history.error.message : ''}
            onLoadOlder={() => void history.fetchNextPage({ cancelRefetch: false })}
            composerHeight={composerHeight}
          />
        )}
        <ChatComposer value={chatText} onChange={setChatText} onSubmit={sendMessage} onHeightChange={setComposerHeight} disabled={routeId !== conversationId || sending || historyLoading || !!historyError} />
      </section>
      {selection && (
        <ExportDocumentDialog
          options={selection.options}
          format={selection.format}
          onClose={() => setExportSelection(null)}
          onSelect={(index) => {
            setExportSelection(null)
            void exportMessage(selection.messageId, selection.format, index)
          }}
        />
      )}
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

        .list-status {
          padding: 8px;
          color: #5e6f63;
          font-size: 12px;
        }

        .conversation-list {
          min-height: 0;
          flex: 1;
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
          position: relative;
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
