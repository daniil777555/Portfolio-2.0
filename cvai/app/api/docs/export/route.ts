import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, requireSameOrigin, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool } from '@/lib/db'
import { googleOAuthClient } from '@/lib/google'
import { decryptSecret, encryptSecret } from '@/lib/security'
import { storedFilePath } from '@/lib/files'
import { readFile } from 'node:fs/promises'

const exportSchema = z.union([
  z.strictObject({ fileId: z.uuid() }),
  z.strictObject({ messageId: z.uuid() })
])

function markdownToDocumentText(markdown: string): string {
  return markdown.split(/\r?\n/).map((line) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) return heading[1]
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/)
    if (bullet) return `• ${bullet[1]}`
    return line
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/_(.*?)_/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  }).join('\n')
}

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request)
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const body: unknown = await request.json().catch(() => null)
    const parsed = exportSchema.safeParse(body)
    if (!parsed.success) throw new HttpError('Choose a valid draft to export.', 400)
    const selection = parsed.data
    const [documentResult, connectionResult] = await Promise.all([
      'messageId' in selection
        ? getPool().query<{ original_name: string, kind: string, markdown_path: string | null, content: string | null }>(
          `SELECT 'CV draft.md' AS original_name, 'message' AS kind, NULL AS markdown_path, m.content
           FROM messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE m.id = $1 AND m.role = 'assistant' AND m.include_in_context AND c.user_id = $2`,
          [selection.messageId, userId]
        )
        : getPool().query<{ original_name: string, kind: string, markdown_path: string | null, content: string | null }>(
          'SELECT original_name, kind, markdown_path, NULL AS content FROM user_files WHERE id = $1 AND user_id = $2',
          [selection.fileId, userId]
        ),
      getPool().query<{ tokens_encrypted: string }>(
        'SELECT tokens_encrypted FROM google_docs_connections WHERE user_id = $1',
        [userId]
      )
    ])
    const file = documentResult.rows[0]
    const connection = connectionResult.rows[0]
    if (!file) throw new HttpError('Draft not found.', 404)
    if (file.kind !== 'draft' && file.kind !== 'message') throw new HttpError('Only generated drafts can be exported.', 400)
    if (!connection) throw new HttpError('Connect Google Docs in Settings first.', 412)

    let markdown: string
    if (file.kind === 'message') {
      if (typeof file.content !== 'string') throw new HttpError('The selected message has no content.', 422)
      markdown = file.content
    } else {
      if (!file.markdown_path) throw new HttpError('The stored draft path is missing.', 422)
      try {
        markdown = await readFile(storedFilePath(file.markdown_path), 'utf8')
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          throw new HttpError('The stored draft file is missing.', 404)
        }
        throw error
      }
    }
    if (!markdown.trim()) throw new HttpError('The selected draft has no content.', 422)
    const text = markdownToDocumentText(markdown)
    if (!text.trim()) throw new HttpError('The selected draft has no exportable content.', 422)

    const tokens = JSON.parse(decryptSecret(connection.tokens_encrypted))
    const oauth = googleOAuthClient('/api/docs/google/callback')
    oauth.setCredentials(tokens)
    const access = await oauth.getAccessToken()
    if (!access.token) throw new HttpError('Google Docs authorization expired. Reconnect in Settings.', 401)

    const createResponse = await fetch('https://docs.googleapis.com/v1/documents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: `CVai — ${file.original_name.replace(/\.md$/i, '')}` }),
      signal: AbortSignal.timeout(15_000)
    })
    if (!createResponse.ok) throw new HttpError('Google Docs could not create the document.', 502)
    const document = await createResponse.json() as { documentId?: string }
    if (!document.documentId) throw new HttpError('Google Docs returned an invalid document.', 502)

    const updateResponse = await fetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(document.documentId)}:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: [{ insertText: { location: { index: 1 }, text } }] }),
        signal: AbortSignal.timeout(15_000)
      }
    )
    if (!updateResponse.ok) throw new HttpError('Google Docs created the document but could not add its content.', 502)

    if (oauth.credentials.refresh_token) {
      await getPool().query(
        'UPDATE google_docs_connections SET tokens_encrypted = $2, updated_at = now() WHERE user_id = $1',
        [userId, encryptSecret(JSON.stringify(oauth.credentials))]
      )
    }
    return noStore(NextResponse.json({
      documentUrl: `https://docs.google.com/document/d/${encodeURIComponent(document.documentId)}/edit`
    }))
  } catch (error) {
    return noStore(apiError(error, 'Google Docs export'))
  }
}
