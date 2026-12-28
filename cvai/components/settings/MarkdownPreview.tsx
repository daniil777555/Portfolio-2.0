import { useEffect, useId, useRef } from 'react'
import type { FileRecord } from '@/components/types'
import Eyebrow from '@/components/Eyebrow'
import Notice from '@/components/Notice'

// stale: a delete failed, so the stored file may have changed or be partly removed.
export type ContentState = { partial: boolean, stale?: boolean } & (
  | { status: 'loading', markdown: string | null }
  | { status: 'ready', markdown: string }
  | { status: 'error', message: string, markdown: string | null }
)

export type DraftState = {
  text: string
  saving: boolean
  error: string
  // A save or delete failed, so the stored file may or may not match the last loaded text.
  unconfirmed: boolean
}

// Textareas report every line ending as \n.
function normalizeLineEndings(value: string) {
  return value.replace(/\r\n?/g, '\n')
}

export function isDirty(draft: DraftState, content: ContentState) {
  return draft.unconfirmed || normalizeLineEndings(draft.text) !== normalizeLineEndings(content.markdown ?? '')
}

export default function MarkdownPreview({
  file,
  content,
  draft,
  onClose,
  onRetry,
  onEdit,
  onChange,
  onSave,
  onCancel,
  onDelete
}: {
  file: FileRecord
  content: ContentState
  draft: DraftState | null
  onClose: () => void
  onRetry: () => void
  onEdit: () => void
  onChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
  onDelete: () => void
}) {
  const textareaId = useId()
  const hintId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const editing = draft !== null
  const wasEditing = useRef(editing)
  const loading = content.status === 'loading'
  const error = content.status === 'error' ? content.message : ''
  const saving = draft?.saving ?? false
  const dirty = draft !== null && isDirty(draft, content)
  const stale = content.stale ?? false

  useEffect(() => {
    if (wasEditing.current === editing) return
    wasEditing.current = editing
    const active = document.activeElement
    if (active !== document.body && !sectionRef.current?.contains(active)) return
    const target = editing ? textareaRef.current : editButtonRef.current
    target?.focus()
  }, [editing])

  return (
    <section className="preview-section" ref={sectionRef}>
      <div className="preview-heading">
        <Eyebrow>{editing ? 'EDIT MARKDOWN' : 'MARKDOWN PREVIEW'}</Eyebrow>
        <button className="close-preview" type="button" onClick={onClose} aria-label="Close preview">×</button>
      </div>
      {stale && (
        <Notice variant="error" role="alert">
          Deletion did not complete, so this Markdown may be out of date. Reload to check the saved file, or retry Delete.
          If a retry reports the file is missing, refresh the page to update the list.
          {draft && ' Your edits are kept here as unsaved; Cancel discards them and reloads.'}
        </Notice>
      )}
      {error && (stale || !draft) && <Notice variant="error" role="alert">{error}</Notice>}
      {(stale || (error && !draft)) && (
        <button type="button" className="retry-button" aria-disabled={loading || saving} onClick={() => { if (!loading && !saving) onRetry() }}>
          {stale ? loading ? 'Reloading...' : 'Reload file' : 'Retry preview'}
        </button>
      )}
      {draft
        ? (
          <>
            <label className="editor-label" htmlFor={textareaId}>Markdown for {file.originalName}</label>
            <textarea
              id={textareaId}
              ref={textareaRef}
              className="editor"
              value={draft.text}
              readOnly={saving}
              aria-describedby={hintId}
              rows={10}
              onChange={(event) => onChange(event.target.value)}
            />
            <p className="hint" id={hintId}>
              Saving updates the saved text. If an older upload has a separate original, it stays unchanged.
              {' '}Leaving Settings through app navigation discards unsaved edits.
            </p>
            {draft.error && (
              <Notice variant="error" role="alert">
                {draft.error}<br />
                Your changes may or may not have been saved. Retrying may overwrite newer changes.
              </Notice>
            )}
          </>
        )
        : (
          <>
            {content.markdown === null
              ? loading && <pre className="markdown-preview">Loading preview...</pre>
              : (
                <>
                  {content.partial && <p className="hint">This preview may be partial. Edit loads the full file.</p>}
                  {!stale && !content.partial && content.status !== 'ready' && (
                    <p className="hint">This previously loaded text may be out of date.</p>
                  )}
                  {loading && <p className="hint" role="status">Loading the full file...</p>}
                  <pre className="markdown-preview">{content.markdown}</pre>
                </>
              )}
          </>
        )}
      <div className="preview-actions">
        {draft
          ? (
            <>
              <button type="button" className="primary-button" disabled={saving || loading || !dirty} onClick={onSave}>
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button type="button" className="plain-button" disabled={saving} onClick={onCancel}>Cancel</button>
            </>
          )
          : (
            <button
              type="button"
              ref={editButtonRef}
              className="plain-button"
              aria-disabled={loading}
              onClick={() => { if (!loading) onEdit() }}
            >
              {loading ? 'Loading...' : 'Edit'}
            </button>
          )}
        <button
          type="button"
          className="delete-button"
          disabled={saving}
          onClick={(event) => {
            // Safari does not focus clicked buttons; the dialog restores this focus on cancel.
            event.currentTarget.focus()
            onDelete()
          }}
        >
          Delete
        </button>
      </div>
      <style jsx>{`
        .preview-section {
          padding: 4px 8px 10px;
        }

        .preview-heading {
          display: flex;
          justify-content: space-between;
          gap: 12px;
        }

        .close-preview {
          border: 0;
          background: transparent;
          color: #879087;
          font-size: 18px;
          cursor: pointer;
        }

        .markdown-preview {
          max-height: 260px;
          overflow: auto;
          margin: 11px 0 0;
          padding: 10px;
          border: 1px solid #e9ede7;
          border-radius: 5px;
          background: white;
          color: #535e56;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px;
          line-height: 1.65;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }

        .editor-label {
          display: block;
          margin: 11px 0 6px;
          color: #5d6961;
          font-size: 12px;
          font-weight: 680;
          overflow-wrap: anywhere;
        }

        .editor {
          width: 100%;
          min-height: 160px;
          padding: 10px;
          border: 1px solid #e1e7de;
          border-radius: 5px;
          background: white;
          color: var(--ink);
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px;
          line-height: 1.65;
          resize: vertical;
        }

        .editor:read-only {
          opacity: .7;
        }

        .hint {
          margin: 8px 0 0;
          color: #879087;
          font-size: 12px;
          line-height: 1.6;
        }

        .preview-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 9px;
        }

        .plain-button,
        .delete-button {
          min-height: 34px;
          padding: 0 12px;
          border: 1px solid #dfe5dd;
          border-radius: 6px;
          background: #fffefa;
          color: #50665a;
          font-size: 12px;
          font-weight: 650;
          cursor: pointer;
        }

        .delete-button {
          margin-left: auto;
          border-color: #ecd2ce;
          background: #fff6f4;
          color: var(--red);
        }

        .plain-button:disabled,
        .plain-button[aria-disabled="true"],
        .delete-button:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        button:focus-visible,
        .editor:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 2px;
        }

        .primary-button {
          min-height: 34px;
          padding: 0 12px;
          border: 0;
          border-radius: 6px;
          background: var(--green);
          color: white;
          font-size: 12px;
          font-weight: 650;
          cursor: pointer;
        }

        .retry-button {
          padding: 0;
          border: 0;
          background: transparent;
          color: var(--green);
          font-size: 12px;
          font-weight: 650;
          cursor: pointer;
        }

        .primary-button:hover:not(:disabled) {
          background: var(--green-dark);
        }

        .primary-button:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

      `}</style>
    </section>
  )
}
