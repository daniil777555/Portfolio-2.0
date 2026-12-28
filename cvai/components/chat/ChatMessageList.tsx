'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'
import Link from 'next/link'
import ChatMarkdown from '@/components/chat/ChatMarkdown'
import type { ChatMessage } from '@/components/types'

export default function ChatMessageList({
  messages,
  firstName,
  sending,
  onSuggestion,
  onExport,
  exportingId
}: {
  messages: ChatMessage[]
  firstName: string
  sending: boolean
  onSuggestion: (text: string) => void
  onExport: (messageId: string) => void
  exportingId: string | null
}) {
  const messagesList = useRef<HTMLDivElement>(null)
  const lastMessage = useRef<HTMLDivElement>(null)
  const typingMessage = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const autoScrolling = useRef(false)
  const scrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previousLastMessageId = useRef<string | undefined>(undefined)
  const lastMessageId = messages.at(-1)?.id
  const lastMessageRole = messages.at(-1)?.role

  const updateFollowLatest = useCallback(() => {
    const list = messagesList.current
    const last = lastMessage.current
    if (!list) return
    followLatest.current = !last || list.getBoundingClientRect().bottom >= last.getBoundingClientRect().top - 120
  }, [])

  const finishAutoScroll = useCallback(() => {
    if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
    scrollTimeout.current = null
    autoScrolling.current = false
    updateFollowLatest()
  }, [updateFollowLatest])

  useLayoutEffect(() => {
    const list = messagesList.current
    if (!list) return
    list.addEventListener('scrollend', finishAutoScroll)
    return () => {
      list.removeEventListener('scrollend', finishAutoScroll)
      if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
    }
  }, [finishAutoScroll])

  useLayoutEffect(() => {
    const list = messagesList.current
    const changed = previousLastMessageId.current !== lastMessageId
    previousLastMessageId.current = lastMessageId
    const target = sending && (!changed || lastMessageRole === 'user')
      ? typingMessage.current
      : changed ? lastMessage.current : null
    if (!list || !target || !followLatest.current) return
    const top = list.scrollTop + target.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientTop
    const boundedTop = Math.max(0, Math.min(top, list.scrollHeight - list.clientHeight))
    if (Math.abs(list.scrollTop - boundedTop) < 1) return
    if (scrollTimeout.current !== null) clearTimeout(scrollTimeout.current)
    autoScrolling.current = true
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    list.scrollTo({ top: boundedTop, behavior })
    if (behavior === 'instant') finishAutoScroll()
    else scrollTimeout.current = setTimeout(finishAutoScroll, 1500)
  }, [lastMessageId, lastMessageRole, sending, finishAutoScroll])

  function interruptAutoScroll() {
    const list = messagesList.current
    if (!list || !autoScrolling.current) return
    list.scrollTo({ top: list.scrollTop, behavior: 'instant' })
    finishAutoScroll()
  }

  return (
    <>
      <div
        className="messages"
        ref={messagesList}
        onScroll={() => { if (!autoScrolling.current) updateFollowLatest() }}
        onWheel={interruptAutoScroll}
        onTouchStart={interruptAutoScroll}
        onPointerDown={interruptAutoScroll}
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) interruptAutoScroll()
        }}
      >
        {messages.length === 0 ? (
          <div className="welcome-message">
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
        ) : messages.map((message, index) => (
          <div className={`message-row ${message.role === 'user' ? 'user-row' : ''}`} key={message.id} ref={index === messages.length - 1 ? lastMessage : null}>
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
                  <button type="button" onClick={() => onExport(message.id)} disabled={exportingId !== null}>
                    {exportingId === message.id ? 'Exporting...' : 'Export to Google Docs'}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {sending && (
          <div className="message-row" ref={typingMessage}>
            <div className="assistant-avatar small-avatar">C</div>
            <div className="message-column">
              <div className="message-author">CVai <span>THINKING</span></div>
              <div className="typing-indicator"><i /><i /><i /></div>
            </div>
          </div>
        )}
      </div>
      <style jsx>{`
        .messages {
          min-height: 0;
          flex: 1;
          overflow-y: auto;
          padding: 28px 30px 18px;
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

        .message-row {
          margin: 21px 0;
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

        .message-actions button:disabled {
          opacity: .5;
          cursor: wait;
        }

        @media (max-width: 650px) {
          .messages {
            padding: 21px 15px 14px;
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
    </>
  )
}
