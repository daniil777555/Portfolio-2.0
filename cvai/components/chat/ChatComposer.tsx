'use client'

import { useLayoutEffect, useRef, type SubmitEvent } from 'react'

function resizeTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight}px`
}

export default function ChatComposer({
  value,
  onChange,
  onSubmit,
  onHeightChange,
  disabled
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void
  onHeightChange: (height: number) => void
  disabled: boolean
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  useLayoutEffect(() => {
    if (textareaRef.current) resizeTextarea(textareaRef.current)
  }, [value])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    let width = textarea.getBoundingClientRect().width
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      resizeTextarea(textarea)
    })
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const form = formRef.current
    if (!form) return
    const updateHeight = () => {
      const bottomMargin = parseFloat(window.getComputedStyle(form).marginBottom)
      onHeightChange(Math.ceil(form.getBoundingClientRect().height + bottomMargin))
    }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(form)
    return () => observer.disconnect()
  }, [onHeightChange])

  return (
    <form className="composer" ref={formRef} onSubmit={onSubmit}>
      <label className="sr-only" htmlFor="chat-input">Your message</label>
      <textarea
        id="chat-input"
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }
        }}
        placeholder="Tell me what you want to work on..."
        maxLength={4000}
        rows={2}
        disabled={disabled}
      />
      <div className="composer-footer">
        <span>CV-related requests only · Shift + Enter for a new line</span>
        <button className="send-button" type="submit" disabled={!value.trim() || disabled} aria-label="Send message">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.6 19.4 20 12 4.6 4.6 4 10.3l9 1.7-9 1.7.6 5.7Z" /></svg>
        </button>
      </div>
      <style jsx>{`
        .composer {
          position: absolute;
          z-index: 1;
          bottom: 0;
          left: 50%;
          width: calc(100% - 36px);
          max-width: 720px;
          margin: 0 0 18px;
          padding: 13px 15px 10px;
          border: 1px solid #e2e8df;
          border-radius: 9px;
          background: white;
          transform: translateX(-50%);
          transition: border-color .15s, box-shadow .15s;
        }

        .composer:focus-within {
          border-color: #a9c5af;
          box-shadow: 0 0 0 3px rgb(43 107 86 / 7%);
        }

        textarea {
          width: 100%;
          resize: none;
          min-height: 42px;
          max-height: 300px;
          overflow-y: auto;
          border: 0;
          outline: 0;
          background: white;
          color: var(--ink);
          font-size: 12px;
          line-height: 1.6;
        }

        textarea::placeholder {
          color: #a2aaa3;
        }

        .composer-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-top: 7px;
          color: #a0a8a0;
          font-size: 12px;
        }

        .send-button {
          width: 31px;
          height: 31px;
          flex: 0 0 31px;
          display: grid;
          place-items: center;
          border: 0;
          border-radius: 8px;
          background: var(--green);
          color: white;
          cursor: pointer;
          transition: background .15s, opacity .15s;
        }

        .send-button:hover:not(:disabled) {
          background: var(--green-dark);
        }

        .send-button:disabled {
          opacity: .35;
          cursor: not-allowed;
        }

        .send-button svg {
          width: 17px;
          height: 17px;
          fill: currentColor;
        }

        @media (max-width: 650px) {
          .composer {
            width: calc(100% - 20px);
            margin-bottom: 10px;
            padding: 11px;
          }

          textarea {
            max-height: 180px;
          }

          .composer-footer {
            align-items: flex-end;
          }

          .composer-footer span {
            max-width: 75%;
            line-height: 1.5;
          }
        }
      `}</style>
    </form>
  )
}
