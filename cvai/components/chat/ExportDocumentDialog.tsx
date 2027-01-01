'use client'

import { useId, useRef } from 'react'
import Dialog, { type DialogHandle } from '@/components/Dialog'
import type { ExportOption } from '@/components/types'

const typeLabels: Record<ExportOption['type'], string> = {
  CV: 'CV',
  CoverLetter: 'Cover letter',
  Other: 'Other'
}

export default function ExportDocumentDialog({
  options,
  format,
  onClose,
  onSelect
}: {
  options: ExportOption[]
  format: 'docs' | 'pdf'
  onClose: () => void
  onSelect: (index: number) => void
}) {
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<DialogHandle>(null)

  return (
    <Dialog ref={dialogRef} aria-labelledby={titleId} aria-describedby={descriptionId} onClose={onClose}>
      <h2 id={titleId}>Choose a document</h2>
      <p id={descriptionId}>Select a document to export {format === 'pdf' ? 'as PDF' : 'to Google Docs'}.</p>
      <div className="options">
        {options.map((option) => (
          <button type="button" key={option.index} onClick={() => onSelect(option.index)}>
            {typeLabels[option.type]} — document {option.index + 1}
          </button>
        ))}
      </div>
      <button type="button" className="cancel" onClick={() => dialogRef.current?.close()}>Cancel</button>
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

        .options {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        button {
          min-height: 38px;
          padding: 8px 14px;
          border: 1px solid var(--line);
          border-radius: 7px;
          background: var(--paper);
          color: var(--ink);
          font-size: 12px;
          cursor: pointer;
        }

        .options button {
          text-align: left;
        }

        button:hover {
          background: var(--soft);
        }

        button:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 3px;
        }

        .cancel {
          display: block;
          margin: 16px 0 0 auto;
        }
      `}</style>
    </Dialog>
  )
}
