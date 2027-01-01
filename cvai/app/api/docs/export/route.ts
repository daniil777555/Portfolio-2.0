import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, requireSameOrigin, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool } from '@/lib/db'
import { GoogleDocsConnectionEntity } from '@/lib/entities/google-docs-connection'
import { UserFileEntity } from '@/lib/entities/user-file'
import { prepareExportDocument } from '@/lib/export-document'
import { googleOAuthClient } from '@/lib/google'
import { GoogleDocsFormatError, googleDocsRequests } from '@/lib/google-docs-format'
import { getOrmDataSource } from '@/lib/orm'
import { decryptSecret, encryptSecret } from '@/lib/security'
import { storedFilePath } from '@/lib/files'
import { readFile } from 'node:fs/promises'

const exportSchema = z.union([
  z.strictObject({ fileId: z.uuid() }),
  z.strictObject({ messageId: z.uuid(), documentIndex: z.number().int().nonnegative().optional() })
])

const googleErrorSchema = z.object({
  error: z.object({
    details: z.array(z.object({ reason: z.string().optional() })).optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional()
  })
})

const googleTokenErrorSchema = z.object({
  response: z.object({ data: z.object({ error: z.string() }) })
})

async function googleApiHttpError(response: Response, operation: 'create' | 'update'): Promise<HttpError> {
  let reasons: string[] = []
  if (response.status === 403) {
    try {
      const body: unknown = await response.json()
      const parsed = googleErrorSchema.safeParse(body)
      if (parsed.success) {
        reasons = [...(parsed.data.error.details ?? []), ...(parsed.data.error.errors ?? [])]
          .flatMap((detail) => detail.reason ? [detail.reason] : [])
      }
    } catch {
      console.error(`Google Docs ${operation} error response could not be read`)
    }
  }

  const prefix = operation === 'update' ? 'Google Docs created a document but could not add its content. ' : ''
  let category = 'unknown'
  let message = 'Google Docs could not complete the export. Please try again later.'
  let status = 502
  if (response.status === 401) {
    category = 'authorization'
    message = 'Google Docs authorization expired. Reconnect in Settings.'
    status = 401
  } else if (reasons.some((reason) => ['SERVICE_DISABLED', 'accessNotConfigured'].includes(reason))) {
    category = 'service_disabled'
    message = 'Google Docs export is currently unavailable. Your draft is still in CVai; please try again later.'
    status = 403
  } else if (reasons.some((reason) => ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions'].includes(reason))) {
    category = 'insufficient_scope'
    message = 'Google Docs authorization lacks document access. Reconnect in Settings and grant access.'
    status = 403
  } else if (response.status === 429 || reasons.some((reason) => ['RATE_LIMIT_EXCEEDED', 'QUOTA_EXCEEDED', 'rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].includes(reason))) {
    category = 'quota'
    message = 'Google Docs has reached its usage limit. Wait a while, then try again.'
    status = 429
  } else if (response.status === 403) {
    status = 403
  }
  console.error(`Google Docs ${operation} failed (HTTP ${response.status}, ${category})`)
  const suffix = operation === 'update' ? ' Check Google Drive before trying again.' : ''
  return new HttpError(prefix + message + suffix, status)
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
    const dataSourcePromise = getOrmDataSource()
    type ExportDocument = {
      original_name: string
      kind: string
      markdown_path: string | null
      content: string | null
    }
    const documentPromise: Promise<ExportDocument | undefined> = 'messageId' in selection
      ? getPool().query<ExportDocument>(
          `SELECT 'CV draft.md' AS original_name, 'message' AS kind, NULL AS markdown_path, m.content
           FROM messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE m.id = $1 AND m.role = 'assistant' AND m.include_in_context AND c.user_id = $2`,
          [selection.messageId, userId]
        ).then(({ rows }) => rows[0])
      : dataSourcePromise.then((dataSource) => dataSource.getRepository(UserFileEntity)
        .findOne({
          select: { originalName: true, kind: true, markdownPath: true },
          where: { id: selection.fileId, userId }
        })
        .then((file) => file ? {
          original_name: file.originalName,
          kind: file.kind,
          markdown_path: file.markdownPath,
          content: null
        } : undefined))
    const connectionPromise = dataSourcePromise.then((dataSource) =>
      dataSource.getRepository(GoogleDocsConnectionEntity).findOne({
        select: { tokensEncrypted: true },
        where: { userId }
      })
        .then((connection) => connection ? { tokens_encrypted: connection.tokensEncrypted } : undefined)
    )
    const [file, connection] = await Promise.all([documentPromise, connectionPromise])
    if (!file) throw new HttpError('Draft not found.', 404)
    if (file.kind !== 'draft' && file.kind !== 'message') throw new HttpError('Only generated drafts can be exported.', 400)
    if (!connection) throw new HttpError('Connect Google Docs in Settings first.', 412)

    let markdown: string
    if (file.kind === 'message') {
      if (typeof file.content !== 'string') throw new HttpError('The selected message has no content.', 422)
      markdown = file.content
    } else {
      if (!file.markdown_path) {
        console.error('Google Docs export failed (draft_path_missing)')
        throw new HttpError('The saved draft could not be found.', 422)
      }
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
    const { isCv, title, blocks } = prepareExportDocument(
      markdown,
      file.kind,
      file.original_name,
      'documentIndex' in selection ? selection.documentIndex : undefined
    )

    let requests
    try {
      requests = googleDocsRequests({ isCv, blocks })
    } catch (error) {
      if (!(error instanceof GoogleDocsFormatError)) throw error
      console.error('Google Docs export failed (unsupported_content)')
      throw new HttpError('This document contains content that could not be exported. Please edit it and try again.', 422)
    }

    const tokens = JSON.parse(decryptSecret(connection.tokens_encrypted))
    const oauth = googleOAuthClient('/api/docs/google/callback')
    oauth.setCredentials(tokens)
    let access
    try {
      access = await oauth.getAccessToken()
    } catch (error) {
      const tokenError = googleTokenErrorSchema.safeParse(error)
      if ((tokenError.success && tokenError.data.response.data.error === 'invalid_grant') ||
          (error instanceof Error && error.message === 'No refresh token or refresh handler callback is set.')) {
        console.error('Google Docs token refresh failed (authorization)')
        throw new HttpError('Google Docs authorization expired. Reconnect in Settings.', 401)
      }
      console.error('Google Docs token refresh failed (unavailable)')
      throw new HttpError('Google Docs is temporarily unavailable. Please try again later.', 503)
    }
    if (!access.token) throw new HttpError('Google Docs authorization expired. Reconnect in Settings.', 401)

    const createResponse = await fetch('https://docs.googleapis.com/v1/documents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: `CVai — ${title}` }),
      signal: AbortSignal.timeout(15_000)
    })
    if (!createResponse.ok) throw await googleApiHttpError(createResponse, 'create')
    const document = await createResponse.json().catch(() => null) as { documentId?: unknown } | null
    if (!document || typeof document.documentId !== 'string' || !document.documentId) {
      console.error('Google Docs create failed (document_id_missing)')
      throw new HttpError('The document may have been created, but the export could not be completed. Check Google Drive before trying again.', 502)
    }

    try {
      const updateResponse = await fetch(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(document.documentId)}:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests }),
          signal: AbortSignal.timeout(15_000)
        }
      )
      if (!updateResponse.ok) throw await googleApiHttpError(updateResponse, 'update')

      if (oauth.credentials.refresh_token) {
        await getPool().query(
          'UPDATE google_docs_connections SET tokens_encrypted = $2, updated_at = now() WHERE user_id = $1',
          [userId, encryptSecret(JSON.stringify(oauth.credentials))]
        )
      }
    } catch (error) {
      if (error instanceof HttpError) throw error
      console.error('Google Docs export failed after document creation (update_or_token_storage)')
      throw new HttpError('The document was created, but the export could not be confirmed. Check Google Drive before trying again.', 502)
    }
    return noStore(NextResponse.json({
      documentUrl: `https://docs.google.com/document/d/${encodeURIComponent(document.documentId)}/edit`
    }))
  } catch (error) {
    return noStore(apiError(error, 'Google Docs export'))
  }
}
