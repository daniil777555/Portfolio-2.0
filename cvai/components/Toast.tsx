import { useEffect, useRef, useState, type ReactNode } from 'react'

export function ToastViewport({ children }: { children: ReactNode }) {
  return (
    <div className="toast-viewport" aria-label="Notifications">
      {children}
      <style jsx>{`
        .toast-viewport {
          position: fixed;
          z-index: 100;
          top: max(20px, env(safe-area-inset-top));
          right: max(20px, env(safe-area-inset-right));
          width: min(390px, calc(100vw - 32px));
          max-height: calc(100dvh - 40px);
          display: flex;
          flex-direction: column;
          gap: 10px;
          overflow: visible;
          pointer-events: none;
        }

        @media (max-width: 650px) {
          .toast-viewport {
            top: auto;
            right: auto;
            bottom: max(16px, env(safe-area-inset-bottom));
            left: 50%;
            transform: translateX(-50%);
          }
        }
      `}</style>
    </div>
  )
}

export function Toast({
  variant,
  children,
  onDismiss,
  duration
}: {
  variant: 'info' | 'error' | 'success'
  children: ReactNode
  onDismiss: () => void
  duration?: number
}) {
  const [closing, setClosing] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const dismissRef = useRef(onDismiss)
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    dismissRef.current = onDismiss
  }, [onDismiss])

  useEffect(() => {
    if (duration === undefined || closing || hovered || focused) return
    const timer = setTimeout(() => setClosing(true), duration)
    return () => clearTimeout(timer)
  }, [duration, closing, hovered, focused])

  useEffect(() => {
    if (!closing) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    exitTimer.current = setTimeout(() => dismissRef.current(), reducedMotion ? 0 : 300)
    return () => {
      if (exitTimer.current !== null) clearTimeout(exitTimer.current)
      exitTimer.current = null
    }
  }, [closing])

  return (
    <div
      className={`toast toast-${variant}`}
      data-closing={closing}
      role={variant === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
      onAnimationEnd={(event) => {
        if (closing && event.target === event.currentTarget) {
          if (exitTimer.current !== null) clearTimeout(exitTimer.current)
          exitTimer.current = null
          onDismiss()
        }
      }}
    >
      <span className="toast-icon" aria-hidden="true">{variant === 'error' ? '!' : variant === 'success' ? '✓' : 'i'}</span>
      <div className="toast-content">{children}</div>
      <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => setClosing(true)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
      <style jsx>{`
        .toast {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 14px;
          border: 1px solid;
          border-radius: 10px;
          box-shadow: 0 12px 32px rgb(23 39 31 / 14%);
          max-height: calc(50dvh - 40px);
          overflow-y: auto;
          font-size: 13px;
          line-height: 1.5;
          overflow-wrap: anywhere;
          pointer-events: auto;
          animation: toast-enter 250ms ease-out both;
        }

        .toast[data-closing="true"] {
          animation: toast-exit 250ms ease-in both;
        }

        .toast-error {
          border-color: #ecd2ce;
          background: #fff6f4;
          color: var(--red);
        }

        .toast-success {
          border-color: #d3e6d7;
          background: #f1f8f1;
          color: #3d7152;
        }

        .toast-info {
          border-color: #cddfea;
          background: #f3f9fc;
          color: #32627a;
        }

        .toast-icon {
          width: 20px;
          height: 20px;
          flex: 0 0 20px;
          display: grid;
          place-items: center;
          border: 1px solid currentColor;
          border-radius: 50%;
          font-weight: 700;
        }

        .toast-content {
          min-width: 0;
          flex: 1;
        }

        .toast-content :global(a) {
          text-decoration: underline;
          text-underline-offset: 2px;
        }

        .toast-close {
          width: 32px;
          height: 32px;
          flex: 0 0 32px;
          display: grid;
          place-items: center;
          padding: 0;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: inherit;
          cursor: pointer;
        }

        .toast-close svg {
          width: 16px;
          height: 16px;
          fill: none;
          stroke: currentColor;
          stroke-linecap: round;
          stroke-width: 1.75;
        }

        .toast-close:hover {
          background: rgb(0 0 0 / 8%);
        }

        .toast-close:focus-visible {
          outline: 2px solid currentColor;
          outline-offset: 3px;
        }

        @keyframes toast-enter {
          from {
            transform: translateX(calc(100% + 24px));
          }
          to {
            transform: translateX(0);
          }
        }

        @keyframes toast-exit {
          from {
            transform: translateX(0);
          }
          to {
            transform: translateX(calc(100% + 24px));
          }
        }

        @media (max-width: 650px) {
          @keyframes toast-enter {
            from {
              transform: translateY(calc(100% + 16px + env(safe-area-inset-bottom)));
            }
            to {
              transform: translateY(0);
            }
          }

          @keyframes toast-exit {
            from {
              transform: translateY(0);
            }
            to {
              transform: translateY(calc(100% + 16px + env(safe-area-inset-bottom)));
            }
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .toast, .toast[data-closing="true"] {
            animation: none;
          }
        }
      `}</style>
    </div>
  )
}
