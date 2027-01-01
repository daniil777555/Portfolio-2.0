'use client'

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import Link from 'next/link'
import ChatMarkdown from '@/components/chat/ChatMarkdown'
import type { ChatMessage } from '@/components/types'

const typingKey = 'typing-indicator'

export default function ChatMessageList({
  messages,
  firstName,
  sending,
  onSuggestion,
  onExport,
  onExportPdf,
  exportingId,
  pinnedMessageId,
  hasOlder,
  loadingOlder,
  olderError,
  onLoadOlder,
  composerHeight
}: {
  messages: ChatMessage[]
  firstName: string
  sending: boolean
  onSuggestion: (text: string) => void
  onExport: (message: ChatMessage) => void
  onExportPdf: (message: ChatMessage) => void
  exportingId: string | null
  pinnedMessageId: string | null
  hasOlder: boolean
  loadingOlder: boolean
  olderError: string
  onLoadOlder: () => void
  composerHeight: number
}) {
  const messagesList = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const autoScrolling = useRef(false)
  const scrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const positioned = useRef(false)
  const previousLastMessageId = useRef<string | undefined>(undefined)
  const focusedId = useRef<string | null>(null)
  const olderRequested = useRef(false)
  const count = messages.length + (sending && messages.length > 0 ? 1 : 0)
  const lastMessageId = messages.at(-1)?.id
  const lastMessageRole = messages.at(-1)?.role

  // The focused row stays mounted outside the visible range, so focus is not lost.
  function extractRange(range: Range) {
    const indexes = defaultRangeExtractor(range)
    const pinned = messages.findIndex((message) => message.id === pinnedMessageId)
    const focused = messages.findIndex((message) => message.id === focusedId.current)
    return [...new Set([...indexes, pinned, focused].filter((index) => index >= 0))].sort((a, b) => a - b)
  }

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    getScrollElement: () => messagesList.current,
    getItemKey: (index) => messages[index]?.id ?? typingKey,
    estimateSize: () => 140,
    overscan: 4,
    paddingStart: 49,
    paddingEnd: 18 + composerHeight,
    rangeExtractor: extractRange,
    // Keeps the row at the top of the viewport in place when older messages are prepended.
    anchorTo: 'end',
    // Following new messages is decided here, not by pinning the end of the list.
    scrollEndThreshold: -1
  })

  const updateFollowLatest = useCallback(() => {
    const list = messagesList.current
    if (!list) return
    const last = virtualizer.measurementsCache[messages.length - 1]
    followLatest.current = !last || list.scrollTop + list.clientHeight - composerHeight >= last.start - 120
  }, [composerHeight, messages.length, virtualizer])

  const finishAutoScroll = useCallback(() => {
    if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
    scrollTimeout.current = null
    autoScrolling.current = false
    updateFollowLatest()
  }, [updateFollowLatest])

  useEffect(() => {
    const list = messagesList.current
    if (!list) return
    list.addEventListener('scrollend', finishAutoScroll)
    return () => list.removeEventListener('scrollend', finishAutoScroll)
  }, [finishAutoScroll])

  useEffect(() => () => {
    if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
  }, [])

  // Effects that run again (Strict Mode) also restart the virtualizer, so position again.
  useLayoutEffect(() => () => { positioned.current = false }, [])

  useLayoutEffect(() => {
    if (messages.length === 0) {
      positioned.current = false
      previousLastMessageId.current = undefined
      return
    }
    const changed = previousLastMessageId.current !== lastMessageId
    previousLastMessageId.current = lastMessageId
    if (!positioned.current) {
      positioned.current = true
      virtualizer.scrollToIndex(count - 1, { align: 'start' })
      return
    }
    const target = sending && (!changed || lastMessageRole === 'user')
      ? messages.length
      : changed ? messages.length - 1 : null
    if (target === null || !followLatest.current) return
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
    autoScrolling.current = behavior === 'smooth'
    if (behavior === 'smooth') scrollTimeout.current = setTimeout(finishAutoScroll, 1500)
    virtualizer.scrollToIndex(target, { align: 'start', behavior })
    // Only a new last message or the typing state may move the reader, not prepended pages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessageId, sending])

  function interruptAutoScroll() {
    const list = messagesList.current
    if (!list || !autoScrolling.current) return
    virtualizer.scrollToOffset(list.scrollTop)
    finishAutoScroll()
  }

  const loadOlderNearTop = useCallback(() => {
    const list = messagesList.current
    if (!list?.clientHeight || !positioned.current || !hasOlder || loadingOlder || olderError || olderRequested.current) return
    // A list shorter than its viewport stays at the top, so it loads without scrolling.
    if (list.scrollTop > 120) return
    olderRequested.current = true
    onLoadOlder()
  }, [hasOlder, loadingOlder, olderError, onLoadOlder])

  // A request is released only once its result has been rendered.
  useEffect(() => {
    olderRequested.current = false
  }, [loadingOlder, messages.length, olderError])

  const totalSize = virtualizer.getTotalSize()
  useEffect(() => {
    const list = messagesList.current
    if (!list) return
    // Wait a frame, so that scroll positioning for this render has been applied.
    let frame = requestAnimationFrame(loadOlderNearTop)
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(loadOlderNearTop)
    })
    observer.observe(list)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [loadOlderNearTop, messages.length, totalSize])

  return (
    <div className="messages-region">
      {(loadingOlder || olderError) && (
        <div className="older-status">
          {loadingOlder ? <span role="status">Loading older messages...</span> : (
            <span role="alert">{olderError} <button type="button" onClick={onLoadOlder}>Retry older messages</button></span>
          )}
        </div>
      )}
      <div
        className="messages"
        ref={messagesList}
        role="region"
        aria-label="Conversation messages"
        tabIndex={0}
        onScroll={() => {
          if (!autoScrolling.current) updateFollowLatest()
          loadOlderNearTop()
        }}
        onWheel={interruptAutoScroll}
        onTouchStart={interruptAutoScroll}
        onPointerDown={interruptAutoScroll}
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) interruptAutoScroll()
        }}
      >
        {messages.length === 0 ? (
          <div className="welcome-message" style={{ paddingBottom: 18 + composerHeight }}>
            <div className="assistant-avatar">C</div>
            <div className="welcome-content">
              <div className="message-author">CVai <span>JUST NOW</span></div>
              <div className="assistant-bubble">
                <p>Hi {firstName}, I&apos;m here to help you turn your experience into a clear, compelling CV.</p>
                <p>Tell me what role you&apos;re aiming for, share a draft, or ask me to improve a section.</p>
              </div>
              <div className="suggestions">
                <Link href="/settings">Add my experience <span>↗</span></Link>
                <button type="button" onClick={() => onSuggestion('Help me improve my professional summary.')}>
                  Improve my summary <span>↗</span>
                </button>
                <button type="button" onClick={() => onSuggestion('Help me tailor my CV for a job application.')}>
                  Tailor my CV <span>↗</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="virtual-messages"
            role="list"
            style={{
              height: totalSize
            }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const message = messages[item.index]
              return (
                <div
                  className="virtual-row"
                  key={item.key}
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  data-message-id={message?.id}
                  role="listitem"
                  aria-posinset={item.index + 1}
                  aria-setsize={hasOlder ? -1 : count}
                  style={{
                    transform: `translateY(${item.start}px)`
                  }}
                  onFocus={() => { focusedId.current = message?.id ?? null }}
                  onBlur={() => { focusedId.current = null }}
                >
                  {message ? (
                    <div className={`message-row ${message.role === 'user' ? 'user-row' : ''}`}>
                      {message.role === 'assistant' && <div className="assistant-avatar small-avatar">C</div>}
                      <div className="message-column">
                        <div className="message-author">{message.role === 'assistant' ? 'CVai' : 'YOU'} <span>{message.role === 'assistant' ? message.includeInContext ? 'DRAFTING PARTNER' : 'NOTICE' : 'MESSAGE'}</span></div>
                        <div className={`message-bubble ${message.role === 'user' ? 'user-bubble' : 'assistant-bubble'}`}>
                          {message.role === 'assistant'
                            ? <div className="markdown"><ChatMarkdown>{message.content}</ChatMarkdown></div>
                            : message.content}
                        </div>
                        {message.role === 'assistant' && message.includeInContext && (
                          <div className="message-actions">
                            <button type="button" onClick={() => {
                              const url = URL.createObjectURL(new Blob([message.content], { type: 'text/markdown;charset=utf-8' }))
                              const link = document.createElement('a')
                              link.href = url
                              link.download = 'cvai-reply.md'
                              link.click()
                              window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                            }}>Download Markdown</button>
                            <button type="button" onClick={() => { if (!exportingId) onExportPdf(message) }} aria-disabled={exportingId !== null}>
                              Download PDF
                            </button>
                            <button type="button" onClick={() => { if (!exportingId) onExport(message) }} aria-disabled={exportingId !== null}>
                              {exportingId === message.id ? 'Exporting...' : 'Export to Google Docs'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="message-row">
                      <div className="assistant-avatar small-avatar">C</div>
                      <div className="message-column">
                        <div className="message-author">CVai <span>THINKING</span></div>
                        <div className="typing-indicator"><i /><i /><i /></div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
      <style jsx>{`
        .messages-region {
          position: relative;
          min-height: 0;
          flex: 1;
          display: flex;
          flex-direction: column;
        }

        .older-status {
          position: absolute;
          z-index: 1;
          top: 8px;
          left: 50%;
          width: max-content;
          max-width: calc(100% - 24px);
          padding: 6px 10px;
          border: 1px solid #dfe5dd;
          border-radius: 7px;
          background: #fffefa;
          color: #50665a;
          font-size: 12px;
          transform: translateX(-50%);
        }

        .virtual-messages {
          position: relative;
          width: 100%;
        }

        .virtual-row {
          position: absolute;
          top: 0;
          left: 0;
          display: flow-root;
          width: 100%;
          padding-bottom: 21px;
        }

        .messages {
          min-height: 0;
          flex: 1;
          overflow-y: auto;
          overflow-anchor: none;
          padding: 0 30px;
        }

        .welcome-message {
          padding: 28px 0 18px;
        }

        .welcome-message,
        .message-row {
          display: flex;
          align-items: flex-start;
          gap: 12px;
        }

        .welcome-content,
        .message-column {
          min-width: 0;
          max-width: min(690px, calc(100% - 46px));
        }

        .assistant-avatar {
          width: 31px;
          height: 31px;
          flex: 0 0 31px;
          display: grid;
          place-items: center;
          border-radius: 10px 10px 10px 4px;
          background: #e4f0e7;
          color: var(--green);
          font-family: Georgia, serif;
          font-size: 17px;
        }

        .small-avatar {
          width: 27px;
          height: 27px;
          flex-basis: 27px;
          font-size: 15px;
        }

        .message-author {
          display: flex;
          align-items: center;
          gap: 9px;
          margin: 1px 0 8px;
          color: #3e5548;
          font-size: 12px;
          font-weight: 730;
        }

        .message-author span {
          color: #a0a9a1;
          font-size: 12px;
          font-weight: 650;
          letter-spacing: .75px;
        }

        .message-bubble {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          font-size: 12px;
          line-height: 1.8;
        }

        .assistant-bubble {
          padding: 15px 17px;
          border: 1px solid #e9eee7;
          border-radius: 2px 11px 11px;
          background: #f7f9f5;
          color: #4a544d;
        }

        .assistant-bubble p {
          margin: 0 0 9px;
        }

        .assistant-bubble p:last-child {
          margin-bottom: 0;
        }

        .markdown {
          overflow-x: auto;
          white-space: normal;
        }

        .markdown :global(h1),
        .markdown :global(h2),
        .markdown :global(h3),
        .markdown :global(h4),
        .markdown :global(h5),
        .markdown :global(h6) {
          margin: 0 0 9px;
          font-weight: 700;
          line-height: 1.3;
        }

        .markdown :global(h1) {
          font-size: 1.55em;
        }

        .markdown :global(h2) {
          font-size: 1.35em;
        }

        .markdown :global(h3) {
          font-size: 1.2em;
        }

        .markdown :global(p),
        .markdown :global(ul),
        .markdown :global(ol),
        .markdown :global(blockquote),
        .markdown :global(pre),
        .markdown :global(table) {
          margin: 0 0 9px;
        }

        .markdown :global(ul),
        .markdown :global(ol) {
          padding-left: 22px;
        }

        .markdown :global(ul) {
          list-style: disc;
        }

        .markdown :global(ol) {
          list-style: decimal;
        }

        .markdown :global(pre) {
          overflow-x: auto;
        }

        .markdown :global(pre code) {
          white-space: pre;
        }

        .markdown :global(th),
        .markdown :global(td) {
          padding: 3px 8px;
          border: 1px solid #dfe5dd;
          text-align: left;
        }

        .markdown :global(a) {
          color: var(--green);
          text-decoration: underline;
        }

        .markdown :global(*:last-child) {
          margin-bottom: 0;
        }

        .suggestions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 14px;
        }

        .suggestions button,
        .suggestions :global(a) {
          display: inline-flex;
          align-items: center;
          white-space: nowrap;
          padding: 8px 10px;
          border: 1px solid #e1e9e1;
          border-radius: 6px;
          background: #fffefa;
          color: #5b7364;
          font-size: 12px;
          cursor: pointer;
        }

        .suggestions button:hover,
        .suggestions :global(a:hover) {
          border-color: #b9cfbe;
          background: #f3f8f2;
        }

        .suggestions button span,
        .suggestions :global(a span) {
          margin-left: 6px;
          color: #87a290;
        }

        .user-row {
          justify-content: flex-end;
        }

        .user-row .message-column {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
        }

        .user-row .message-author {
          color: #8a928b;
        }

        .user-bubble {
          max-width: 100%;
          padding: 12px 15px;
          border: 1px solid #d9e7dc;
          border-radius: 11px 2px 11px 11px;
          background: #edf5ee;
          color: #344a3c;
        }

        .typing-indicator {
          width: 59px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          border: 1px solid #e9eee7;
          border-radius: 2px 10px 10px;
          background: #f7f9f5;
        }

        .typing-indicator i {
          width: 4px;
          height: 4px;
          border-radius: 50%;
          background: #7e9d88;
          animation: pulse 1s ease-in-out infinite;
        }

        .typing-indicator i:nth-child(2) {
          animation-delay: .15s;
        }

        .typing-indicator i:nth-child(3) {
          animation-delay: .3s;
        }

        @keyframes pulse {
          50% {
            opacity: .25;
            transform: translateY(-2px);
          }
        }

        .message-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 8px;
        }

        .message-actions button {
          padding: 6px 9px;
          border: 1px solid #dbe8dc;
          border-radius: 6px;
          background: #fffefa;
          color: #50665a;
          font-size: 12px;
          cursor: pointer;
        }

        .message-actions button[aria-disabled="true"] {
          opacity: .5;
          cursor: wait;
        }

        @media (max-width: 650px) {
          .messages {
            padding: 0 15px;
          }

          .welcome-message,
          .message-row {
            gap: 8px;
          }

          .welcome-content,
          .message-column {
            max-width: calc(100% - 36px);
          }

        }
      `}</style>
    </div>
  )
}
