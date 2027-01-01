import { HttpError } from '@/lib/api'
import { extractAssistantResponse } from '@/lib/assistant-response'

export function prepareExportDocument(content: string, kind: 'draft' | 'message', originalName: string, documentIndex?: number) {
  const documents = kind === 'message' ? extractAssistantResponse(content) : null
  if (documents === null) {
    if (documentIndex !== undefined) throw new HttpError('Choose a valid document to export.', 400)
    return {
      isCv: kind === 'draft',
      title: originalName.replace(/\.md$/i, ''),
      blocks: [{ markdown: content, sectionHeading: false }]
    }
  }

  if (documentIndex === undefined && documents.length !== 1) throw new HttpError('Choose a document to export.', 400)
  const selected = documents[documentIndex ?? 0]
  if (!selected) throw new HttpError('Choose a valid document to export.', 400)

  return {
    isCv: selected.type === 'CV',
    title: selected.type === 'CV' ? 'CV' : selected.type === 'CoverLetter' ? 'Cover letter' : 'Document',
    blocks: selected.type === 'CV'
      ? selected.content.map((block) => ({ markdown: block.content, sectionHeading: block.type !== 'header' }))
      : [{ markdown: selected.content, sectionHeading: false }]
  }
}
