import { useState } from 'react'
import type { FileRecord } from '@/components/types'
import Eyebrow from '@/components/Eyebrow'
import Notice from '@/components/Notice'

export default function OriginalPreview({
  file,
  stale,
  onClose,
  onDelete
}: {
  file: FileRecord
  stale: boolean
  onClose: () => void
  onDelete: () => void
}) {
  const [failed, setFailed] = useState(false)
  // Only embed or link to this file's same-origin endpoint, never an external viewer.
  const expectedUrl = `/api/files/${encodeURIComponent(file.id)}/original`
  const url = file.original.url === expectedUrl ? expectedUrl : null
  const downloadUrl = url ? `${url}?download=1` : null
  const pdf = file.original.contentType?.split(';')[0].trim().toLowerCase() === 'application/pdf'
  const showPreview = !file.editable && file.original.mode === 'preview' && url

  if (file.editable && !downloadUrl) return null

  return (
    <section className="original-section">
      {!file.editable && (
        <>
          <div className="heading">
            <Eyebrow>ORIGINAL FILE</Eyebrow>
            <button type="button" className="close" onClick={onClose} aria-label="Close preview">×</button>
          </div>
          {stale && (
            <Notice variant="error" role="alert">
              Deletion did not complete. The original or its converted reference may already have been removed; retry Delete or refresh the page.
            </Notice>
          )}
          {showPreview
            ? (
              <>
                <iframe
                  title={`Original preview of ${file.originalName}`}
                  src={url}
                  sandbox={pdf ? undefined : ''}
                  onError={() => setFailed(true)}
                />
                <p className="hint">
                  {failed ? 'The preview could not be loaded.' : 'If the preview is unavailable in your browser, download the original instead.'}
                </p>
              </>
            )
            : <p className="hint">{downloadUrl ? 'Preview is not available for this file type.' : 'The original is unavailable.'}</p>}
        </>
      )}
      <div className="actions">
        {downloadUrl && <a href={downloadUrl}>Download original</a>}
        {!file.editable && (
          <button type="button" className="delete" onClick={(event) => {
            event.currentTarget.focus()
            onDelete()
          }}>Delete</button>
        )}
      </div>
      <style jsx>{`
        .original-section {
          padding: 4px 8px 10px;
        }

        .heading {
          display: flex;
          justify-content: space-between;
          gap: 12px;
        }

        .close {
          border: 0;
          background: transparent;
          color: #879087;
          font-size: 18px;
          cursor: pointer;
        }

        iframe {
          display: block;
          width: 100%;
          height: 320px;
          margin-top: 11px;
          border: 1px solid #e9ede7;
          border-radius: 5px;
          background: white;
        }

        .hint {
          margin: 8px 0 0;
          color: #879087;
          font-size: 12px;
          line-height: 1.6;
        }

        .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          margin-top: 9px;
        }

        a {
          color: var(--green);
          font-size: 12px;
          font-weight: 650;
        }

        .delete {
          min-height: 34px;
          margin-left: auto;
          padding: 0 12px;
          border: 1px solid #ecd2ce;
          border-radius: 6px;
          background: #fff6f4;
          color: var(--red);
          font-size: 12px;
          font-weight: 650;
          cursor: pointer;
        }

        button:focus-visible, a:focus-visible {
          outline: 2px solid var(--green);
          outline-offset: 2px;
        }
      `}</style>
    </section>
  )
}
