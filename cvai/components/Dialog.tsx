'use client'

import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'

export type DialogHandle = {
  close: () => void
}

type DialogProps = {
  children: ReactNode
  onClose: () => void
  closeDisabled?: boolean
  ref?: Ref<DialogHandle>
  'aria-describedby'?: string
} & (
  | { 'aria-label': string, 'aria-labelledby'?: never }
  | { 'aria-label'?: never, 'aria-labelledby': string }
)

export default function Dialog({ children, onClose, closeDisabled = false, ref, ...label }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closingRef = useRef(false)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()

    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
      if (dialog.open) dialog.close()
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  function finishClosing() {
    if (!closingRef.current) return
    closingRef.current = false
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
    onClose()
  }

  function requestClose() {
    if (closeDisabled || closingRef.current) return
    closingRef.current = true
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finishClosing()
      return
    }
    setClosing(true)
    closeTimer.current = setTimeout(finishClosing, 250)
  }

  useImperativeHandle(ref, () => ({ close: requestClose }))

  return (
    <dialog
      ref={dialogRef}
      {...label}
      data-closing={closing}
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          requestClose()
        }
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) {
          requestClose()
        }
      }}
      onTransitionEnd={(event) => {
        if (closing && event.target === event.currentTarget && event.propertyName === 'opacity') {
          finishClosing()
        }
      }}
    >
      <div className="dialog-content" inert={closing}>
        {children}
        <button className="close" type="button" aria-label="Close dialog" disabled={closeDisabled || closing} onClick={requestClose}>
          &times;
        </button>
      </div>
      <style jsx>{`
        dialog {
          position: fixed;
          inset: 0;
          width: min(440px, calc(100% - 28px));
          max-height: calc(100% - 28px);
          margin: auto;
          padding: 0;
          border: 1px solid var(--line);
          border-radius: 12px;
          background: var(--paper);
          color: var(--ink);
          box-shadow: var(--shadow);
          opacity: 1;
          transform: translateY(0);
          transition: opacity 180ms ease, transform 180ms ease;
        }

        dialog::backdrop {
          background: rgb(23 39 31 / 48%);
          opacity: 1;
          transition: opacity 180ms ease;
        }

        dialog[data-closing="true"] {
          opacity: 0;
          transform: translateY(8px);
        }

        dialog[data-closing="true"]::backdrop {
          opacity: 0;
        }

        @starting-style {
          dialog[open] {
            opacity: 0;
            transform: translateY(8px);
          }

          dialog[open]::backdrop {
            opacity: 0;
          }
        }

        .dialog-content {
          position: relative;
          padding: 28px;
        }

        .close {
          position: absolute;
          top: 16px;
          right: 18px;
          padding: 0 4px;
          border: 0;
          background: transparent;
          color: var(--muted);
          font-size: 24px;
          line-height: 1;
          cursor: pointer;
        }

        .close:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .close:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 3px;
        }

        @media (max-width: 480px) {
          .dialog-content {
            padding: 24px 20px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          dialog, dialog::backdrop {
            transition: none;
          }
        }
      `}</style>
    </dialog>
  )
}
