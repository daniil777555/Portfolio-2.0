import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, noStore, requireSameOrigin, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { getPool } from '@/lib/db'
import { prepareExportDocument } from '@/lib/export-document'
import { GoogleDocsFormatError } from '@/lib/google-docs-format'
import { PdfFormatError, renderPdf } from '@/lib/pdf-format'

export const runtime = 'nodejs'

const exportSchema = z.strictObject({
  messageId: z.uuid(),
  documentIndex: z.number().int().nonnegative().optional()
})

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request)
    const userId = await userIdFromRequest(request)
    if (!userId) return noStore(unauthorized())
    const body: unknown = await request.json().catch(() => null)
    const parsed = exportSchema.safeParse(body)
    if (!parsed.success) throw new HttpError('Choose a valid document to export.', 400)

    const result = await getPool().query<{ content: string }>(
      `SELECT m.content FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = $1 AND m.role = 'assistant' AND m.include_in_context AND c.user_id = $2`,
      [parsed.data.messageId, userId]
    )
    const message = result.rows[0]
    if (!message) throw new HttpError('Document not found.', 404)
    if (!message.content.trim()) throw new HttpError('The selected document has no content.', 422)

    const document = prepareExportDocument(message.content, 'message', 'CVai.md', parsed.data.documentIndex)
    let pdf: Buffer
    try {
      pdf = await renderPdf(document)
    } catch (error) {
      if (!(error instanceof GoogleDocsFormatError) && !(error instanceof PdfFormatError)) throw error
      throw new HttpError('This document contains characters or formatting that cannot be exported to PDF. Please edit it and try again.', 422)
    }

    return noStore(new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="CVai.pdf"',
        'X-Content-Type-Options': 'nosniff'
      }
    }))
  } catch (error) {
    return noStore(apiError(error, 'PDF export'))
  }
}
