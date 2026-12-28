'use client'

import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import type { FileRecord } from '@/components/types'
import MarkdownPreview, { isDirty, type ContentState, type DraftState } from '@/components/settings/MarkdownPreview'
import OriginalPreview from '@/components/settings/OriginalPreview'
import DeleteFileDialog from '@/components/settings/DeleteFileDialog'
import Notice from '@/components/Notice'
import SettingsSection from '@/components/settings/SettingsSection'

function readError(value: unknown): string {
  if (value && typeof value === 'object' && 'error' in value && typeof value.error === 'string') {
    return value.error
  }
  return 'Something went wrong. Please try again.'
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record }
  delete next[key]
  return next
}

export default function UserMaterials() {
  const [files, setFiles] = useState<FileRecord[]>([])
  const [selectedFile, setSelectedFile] = useState<FileRecord | null>(null)
  const [previews, setPreviews] = useState<Record<string, ContentState>>({})
  const previewRequests = useRef(new Map<string, Promise<string | null>>())
  const partialIds = useRef(new Set<string>())
  const deletedIds = useRef(new Set<string>())
  const savingIds = useRef(new Set<string>())
  const generations = useRef(new Map<string, number>())
  const [visited, setVisited] = useState<Set<string>>(() => new Set())
  const [staleOriginals, setStaleOriginals] = useState<Set<string>>(() => new Set())
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({})
  const [deleteTarget, setDeleteTarget] = useState<FileRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const deletingRef = useRef(false)
  const focusListRef = useRef(false)
  const listHeadingRef = useRef<HTMLDivElement>(null)
  const [kind, setKind] = useState<'source' | 'instruction'>('source')
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const hasUnsaved = Object.entries(drafts).some(([id, draft]) =>
    draft.saving || (previews[id] !== undefined && isDirty(draft, previews[id])))

  useEffect(() => {
    if (!hasUnsaved) return
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasUnsaved])

  useEffect(() => {
    let active = true
    fetch('/api/files', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json() as { files?: FileRecord[], error?: string }
        if (!response.ok) throw new Error(readError(data))
        if (!active) return
        // Files added while this request was in flight stay at the front.
        setFiles((current) => {
          const known = new Set(current.map((file) => file.id))
          return [
            ...current,
            ...(data.files || []).filter((file) => !known.has(file.id) && !deletedIds.current.has(file.id))
          ]
        })
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load your files.')
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    // Runs after the dialog's own cleanup, once it has unmounted.
    if (deleteTarget || !focusListRef.current) return
    focusListRef.current = false
    listHeadingRef.current?.focus()
  }, [deleteTarget])

  // Requests started before this call can no longer update the cache or the preview.
  function invalidateRequests(id: string) {
    generations.current.set(id, (generations.current.get(id) ?? 0) + 1)
    previewRequests.current.delete(id)
  }

  function loadFull(file: FileRecord): Promise<string | null> {
    const id = file.id
    const existing = previewRequests.current.get(id)
    if (existing) return existing
    const generation = generations.current.get(id)
    const outdated = () => deletedIds.current.has(id) || generations.current.get(id) !== generation
    setPreviews((current) => ({
      ...current,
      [id]: {
        status: 'loading',
        markdown: current[id]?.markdown ?? null,
        partial: current[id]?.partial ?? false,
        stale: current[id]?.stale
      }
    }))
    const request = fetch(`/api/files/${id}`, { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as { markdown?: unknown, error?: string }
        if (!response.ok) throw new Error(readError(data))
        if (typeof data.markdown !== 'string') throw new Error('The file preview was missing.')
        const markdown = data.markdown
        if (outdated()) return null
        partialIds.current.delete(id)
        setPreviews((current) => ({ ...current, [id]: { status: 'ready', markdown, partial: false } }))
        return markdown
      })
      .catch((previewError: unknown) => {
        if (outdated()) return null
        previewRequests.current.delete(id)
        setPreviews((current) => ({
          ...current,
          [id]: {
            status: 'error',
            message: previewError instanceof Error ? previewError.message : 'Could not load the preview.',
            markdown: current[id]?.markdown ?? null,
            partial: current[id]?.partial ?? false,
            stale: current[id]?.stale
          }
        }))
        return null
      })
    previewRequests.current.set(id, request)
    return request
  }

  function showPreview(file: FileRecord) {
    setSelectedFile(file)
    setVisited((current) => new Set(current).add(file.id))
    if (file.editable && !partialIds.current.has(file.id)) void loadFull(file)
  }

  async function startEdit(file: FileRecord) {
    setError('')
    setNotice('')
    const markdown = await loadFull(file)
    if (markdown === null || deletedIds.current.has(file.id)) return
    setDrafts((current) => current[file.id]
      ? current
      : { ...current, [file.id]: { text: markdown, saving: false, error: '', unconfirmed: false } })
  }

  function changeDraft(id: string, text: string) {
    setDrafts((current) => current[id] ? { ...current, [id]: { ...current[id], text } } : current)
  }

  function cancelEdit(file: FileRecord) {
    const draft = drafts[file.id]
    if (!draft || savingIds.current.has(file.id)) return
    setDrafts((current) => withoutKey(current, file.id))
    if (draft.unconfirmed) {
      invalidateRequests(file.id)
      void loadFull(file)
    }
  }

  async function saveDraft(file: FileRecord) {
    const id = file.id
    const draft = drafts[id]
    if (!draft || savingIds.current.has(id)) return
    savingIds.current.add(id)
    setDrafts((current) => ({ ...current, [id]: { ...draft, saving: true, error: '' } }))
    setError('')
    setNotice('')
    try {
      const response = await fetch(`/api/files/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: draft.text })
      })
      const data = await response.json().catch(() => ({})) as { markdown?: unknown, error?: string }
      if (!response.ok || typeof data.markdown !== 'string') throw new Error(readError(data))
      const markdown = data.markdown
      invalidateRequests(id)
      previewRequests.current.set(id, Promise.resolve(markdown))
      partialIds.current.delete(id)
      setPreviews((current) => ({ ...current, [id]: { status: 'ready', markdown, partial: false } }))
      setDrafts((current) => withoutKey(current, id))
      setNotice(`Changes to ${file.originalName} saved.`)
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Could not save your changes.'
      setDrafts((current) => ({ ...current, [id]: { ...draft, saving: false, error: message, unconfirmed: true } }))
    } finally {
      savingIds.current.delete(id)
    }
  }

  function askDelete(file: FileRecord) {
    if (savingIds.current.has(file.id)) return
    setError('')
    setNotice('')
    setDeleteError('')
    setDeleted(false)
    setDeleteTarget(file)
  }

  // A failed delete is not atomic, so nothing loaded earlier can be trusted.
  function markStale(id: string) {
    invalidateRequests(id)
    partialIds.current.delete(id)
    setStaleOriginals((current) => new Set(current).add(id))
    setPreviews((current) => {
      const content = current[id]
      if (!content) return current
      let next: ContentState = { ...content, stale: true }
      // The discarded request will never finish this loading state.
      if (content.status === 'loading') {
        next = content.markdown === null
          ? { status: 'error', message: 'Reload to view this file.', markdown: null, partial: content.partial, stale: true }
          : { status: 'ready', markdown: content.markdown, partial: content.partial, stale: true }
      }
      return { ...current, [id]: next }
    })
    setDrafts((current) => current[id] ? { ...current, [id]: { ...current[id], unconfirmed: true } } : current)
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return
    const { id, originalName } = deleteTarget
    deletingRef.current = true
    setDeleting(true)
    setDeleteError('')
    try {
      const response = await fetch(`/api/files/${id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({})) as { ok?: unknown, error?: string }
      if (!response.ok || data.ok !== true) throw new Error(readError(data))
      deletedIds.current.add(id)
      previewRequests.current.delete(id)
      partialIds.current.delete(id)
      setFiles((current) => current.filter((item) => item.id !== id))
      setPreviews((current) => withoutKey(current, id))
      setDrafts((current) => withoutKey(current, id))
      setSelectedFile((current) => current?.id === id ? null : current)
      setVisited((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
      setStaleOriginals((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
      setDeleted(true)
      setNotice(`${originalName} deleted.`)
    } catch (removeError) {
      deletingRef.current = false
      setDeleteError(removeError instanceof Error ? removeError.message : 'Could not delete the file.')
      markStale(id)
    } finally {
      setDeleting(false)
    }
  }

  function closeDeleteDialog() {
    focusListRef.current = deleted
    deletingRef.current = false
    setDeleteTarget(null)
  }

  function togglePreview(file: FileRecord) {
    setError('')
    setNotice('')
    if (selectedFile?.id === file.id) {
      setSelectedFile(null)
      return
    }
    showPreview(file)
  }

  async function uploadFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const form = new FormData()
      form.set('file', file)
      form.set('kind', kind)
      const response = await fetch('/api/files', { method: 'POST', body: form })
      const data = await response.json() as { file?: FileRecord, preview?: string, error?: string }
      if (!response.ok || !data.file) throw new Error(readError(data))
      const uploadedFile = data.file
      setFiles((current) => [uploadedFile, ...current.filter((item) => item.id !== uploadedFile.id)])
      if (uploadedFile.editable && typeof data.preview === 'string') {
        // The upload preview may be truncated, so it never enters the full-content cache.
        const markdown = data.preview
        partialIds.current.add(uploadedFile.id)
        setPreviews((current) => ({ ...current, [uploadedFile.id]: { status: 'ready', markdown, partial: true } }))
      }
      showPreview(uploadedFile)
      setNotice('File saved to your materials.')
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Could not upload the file.')
    } finally {
      input.value = ''
      setBusy(false)
    }
  }

  async function saveInstruction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!instruction.trim()) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/instructions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: instruction })
      })
      const data = await response.json() as { id?: string, error?: string }
      if (!response.ok || !data.id) throw new Error(readError(data))
      setInstruction('')
      const added: FileRecord = {
        id: data.id,
        originalName: 'Writing instructions.md',
        kind: 'instruction',
        editable: true,
        original: { mode: 'none', contentType: null, url: null }
      }
      setFiles((current) => [added, ...current.filter((item) => item.id !== added.id)])
      showPreview(added)
      setNotice('Instructions saved as a Markdown file.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save instructions.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection
      number="02"
      title="Your materials"
      description="Your reference files and instructions are kept in your private workspace."
      panel
    >
      {error && <Notice variant="error" role="alert">{error}</Notice>}
      {notice && <Notice variant="success" role="status">{notice}</Notice>}

      <label className="select-label" htmlFor="file-kind">Save this file as</label>
      <select id="file-kind" value={kind} onChange={(event) => setKind(event.target.value as 'source' | 'instruction')}>
        <option value="source">CV / experience reference</option>
        <option value="instruction">Writing instructions</option>
      </select>
      <label className={`upload-box ${busy ? 'disabled' : ''}`}>
        <span className="upload-symbol">↑</span>
        <strong>{busy ? 'Working...' : 'Choose a file to upload'}</strong>
        <span>TXT, MD, PDF, DOCX, PPTX, XLSX, CSV, HTML, JSON, XML · max 15 MB</span>
        <input type="file" accept=".txt,.md,.pdf,.docx,.pptx,.xlsx,.csv,.html,.htm,.json,.xml" onChange={uploadFile} disabled={busy} />
      </label>

      <form className="instruction-form" onSubmit={saveInstruction}>
        <label htmlFor="instructions">Or write instructions</label>
        <textarea id="instructions" value={instruction} onChange={(event) => setInstruction(event.target.value)} maxLength={10000} placeholder="For example: use concise bullet points and a confident, warm tone." rows={3} />
        <button className="secondary-button" disabled={busy || !instruction.trim()}>Save instructions as Markdown</button>
      </form>

      <div className="file-list">
        <div className="list-heading" ref={listHeadingRef} role="heading" aria-level={3} tabIndex={-1}>SAVED FILES <span>{files.length}</span></div>
        {files.length === 0
          ? <p className="empty-files">Your uploaded references and instructions will appear here.</p>
          : files.map((file) => {
            const expanded = selectedFile?.id === file.id
            const preview = previews[file.id]
            const draft = drafts[file.id] ?? null
            const panelId = `file-preview-${file.id}`
            const toggleId = `file-toggle-${file.id}`
            return (
              <div className={`file-card ${expanded ? 'selected' : ''}`} key={file.id}>
                <button id={toggleId} className="file-item" type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => togglePreview(file)}>
                  <span className="file-glyph">{file.kind === 'instruction' ? '≡' : '▤'}</span>
                  <span className="file-label">
                    <strong>{file.originalName}</strong>
                    <small>{file.kind}</small>
                    {draft && preview && isDirty(draft, preview) && <span className="unsaved">Unsaved changes</span>}
                  </span>
                  <span className="file-chevron" aria-hidden="true">›</span>
                </button>
                <div id={panelId} className="file-panel" aria-hidden={!expanded} inert={!expanded}>
                  <div className="file-panel-inner">
                    {file.editable && preview && (
                      <MarkdownPreview
                        file={file}
                        content={preview}
                        draft={draft}
                        onClose={() => {
                          document.getElementById(toggleId)?.focus()
                          setSelectedFile(null)
                        }}
                        onRetry={() => { void loadFull(file) }}
                        onEdit={() => { void startEdit(file) }}
                        onChange={(text) => changeDraft(file.id, text)}
                        onSave={() => { void saveDraft(file) }}
                        onCancel={() => cancelEdit(file)}
                        onDelete={() => askDelete(file)}
                      />
                    )}
                    {visited.has(file.id) && (
                      <OriginalPreview
                        file={file}
                        stale={staleOriginals.has(file.id)}
                        onClose={() => {
                          document.getElementById(toggleId)?.focus()
                          setSelectedFile(null)
                        }}
                        onDelete={() => askDelete(file)}
                      />
                    )}
                  </div>
                </div>
              </div>
            )
          })}
      </div>
      {deleteTarget && (
        <DeleteFileDialog
          file={deleteTarget}
          deleting={deleting}
          deleted={deleted}
          error={deleteError}
          onClose={closeDeleteDialog}
          onConfirm={() => { void confirmDelete() }}
        />
      )}
      <style jsx>{`
        .select-label {
          display: block;
          margin: 0 0 6px;
          color: #5d6961;
          font-size: 12px;
          font-weight: 680;
        }

        select {
          appearance: none;
          width: 100%;
          margin-bottom: 10px;
          padding: 10px 36px 10px 11px;
          border: 1px solid #e1e7de;
          border-radius: 6px;
          outline: 0;
          background: white url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='m2 4 4 4 4-4' fill='none' stroke='%2378827d' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/%3E%3C/svg%3E") no-repeat right 12px center;
          color: var(--ink);
          font-size: 12px;
        }

        select:focus,
        textarea:focus {
          border-color: #a9c5af;
          box-shadow: 0 0 0 3px rgb(43 107 86 / 7%);
        }

        textarea {
          width: 100%;
          padding: 10px 11px;
          border: 1px solid #e1e7de;
          border-radius: 6px;
          outline: 0;
          background: white;
          color: var(--ink);
          font-size: 12px;
          resize: vertical;
          min-height: 74px;
          line-height: 1.6;
        }

        textarea::placeholder {
          color: #a7afa8;
        }

        .upload-box {
          min-height: 105px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 5px;
          border: 1px dashed #cbd9cc;
          border-radius: 7px;
          background: #fafcf8;
          color: #597362;
          cursor: pointer;
          text-align: center;
          transition: background .15s;
        }

        .upload-box:hover {
          background: #f2f8f1;
        }

        .upload-box:focus-within {
          outline: 2px solid #a9c5af;
          outline-offset: 2px;
        }

        .upload-box.disabled {
          opacity: .6;
          cursor: progress;
        }

        .upload-box input {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }

        .upload-box strong {
          font-size: 12px;
        }

        .upload-box span:last-of-type {
          color: #96a098;
          font-size: 12px;
        }

        .upload-symbol {
          width: 24px;
          height: 24px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          background: #e8f1e8;
          font-size: 16px;
        }

        .instruction-form {
          display: grid;
          gap: 8px;
          margin-top: 14px;
        }

        .instruction-form label {
          color: #5d6961;
          font-size: 12px;
          font-weight: 680;
        }

        .secondary-button {
          width: 100%;
          min-height: 37px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          padding: 0 13px;
          border: 1px solid #dfe5dd;
          border-radius: 7px;
          background: #fffefa;
          color: #50665a;
          font-size: 12px;
          font-weight: 650;
          cursor: pointer;
          white-space: nowrap;
        }

        .secondary-button:hover {
          border-color: #bbccbf;
          background: #f7faf6;
        }

        .secondary-button:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .file-list {
          display: grid;
          gap: 5px;
          margin-top: 20px;
        }

        .list-heading {
          display: flex;
          justify-content: space-between;
          margin-bottom: 5px;
          color: #8c958d;
          font-size: 12px;
          font-weight: 760;
          letter-spacing: 1px;
        }

        .list-heading span {
          color: #a9b0a9;
        }

        .list-heading:focus-visible,
        .file-item:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 2px;
        }

        .unsaved {
          color: var(--red);
          font-size: 12px;
        }

        .empty-files {
          margin: 5px 0;
          color: #a0a8a0;
          font-size: 12px;
          line-height: 1.6;
        }

        .file-card {
          min-width: 0;
          border: 1px solid transparent;
          border-radius: 6px;
        }

        .file-card:hover,
        .file-card.selected {
          border-color: #e2e9e0;
          background: #f7faf5;
        }

        .file-item {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 8px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          text-align: left;
          cursor: pointer;
        }

        .file-panel {
          display: grid;
          grid-template-rows: 0fr;
          transition: grid-template-rows 220ms ease;
        }

        .file-card.selected .file-panel {
          grid-template-rows: 1fr;
        }

        .file-panel-inner {
          min-height: 0;
          overflow: hidden;
        }

        .file-glyph {
          color: #75947d;
          font-size: 14px;
        }

        .file-label {
          min-width: 0;
          display: grid;
          gap: 3px;
        }

        .file-label strong {
          overflow: hidden;
          color: #526056;
          font-size: 12px;
          font-weight: 600;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .file-label small {
          color: #9ca49d;
          font-size: 12px;
          text-transform: capitalize;
        }

        .file-chevron {
          margin-left: auto;
          color: #a4ada5;
          font-size: 17px;
          transition: transform 220ms ease;
        }

        .file-card.selected .file-chevron {
          transform: rotate(90deg);
        }

        @media (prefers-reduced-motion: reduce) {
          .file-panel,
          .file-chevron {
            transition: none;
          }
        }
      `}</style>
    </SettingsSection>
  )
}
