'use client'

import { useId, useRef } from 'react'
import Dialog, { type DialogHandle } from '@/components/Dialog'
import Notice from '@/components/Notice'

export default function DeleteAccountDialog({
  deleting,
  error,
  onClose,
  onConfirm
}: {
  deleting: boolean
  error: string
  onClose: () => void
  onConfirm: () => void
}) {
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<DialogHandle>(null)

  return (
    <Dialog ref={dialogRef} aria-labelledby={titleId} aria-describedby={descriptionId} onClose={onClose} closeDisabled={deleting}>
      <h2 id={titleId}>Delete your account?</h2>
      <p id={descriptionId}>
        This permanently deletes your CVai account, conversations, files and settings.
        Documents in your Google account will remain.
      </p>
      {error && <Notice variant="error" role="alert">{error}</Notice>}
      <div className="actions">
        <button type="button" className="cancel" disabled={deleting} onClick={() => dialogRef.current?.close()}>Cancel</button>
        <button type="button" className="confirm" disabled={deleting} onClick={onConfirm}>
          {deleting ? 'Deleting account...' : 'Delete account'}
        </button>
      </div>
      <style jsx>{`
        h2 {
          margin: 0 30px 0 0;
          color: var(--ink);
          font-size: 20px;
          letter-spacing: -.02em;
        }

        p {
          margin: 12px 0 20px;
          color: var(--muted);
          font-size: 13px;
          line-height: 1.6;
        }

        .actions {
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 10px;
        }

        button {
          min-height: 38px;
          padding: 0 14px;
          border-radius: 7px;
          font-size: 12px;
          font-weight: 650;
          white-space: nowrap;
          cursor: pointer;
        }

        .cancel {
          border: 1px solid var(--line);
          background: var(--paper);
          color: var(--ink);
        }

        .cancel:hover:not(:disabled) {
          background: var(--soft);
        }

        .confirm {
          border: 1px solid #ecd2ce;
          background: #fff6f4;
          color: var(--red);
        }

        .confirm:hover:not(:disabled) {
          background: #fce9e5;
        }

        button:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 3px;
        }

        button:disabled {
          opacity: .6;
          cursor: not-allowed;
        }
      `}</style>
    </Dialog>
  )
}
