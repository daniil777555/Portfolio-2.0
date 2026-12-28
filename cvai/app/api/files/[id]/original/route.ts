import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { inTransaction, lockUser } from '@/lib/db'
import {
  checkStoredDirectory, dataRoot, originalPresentation, ownedFilePaths, safeOriginalName
} from '@/lib/files'

const securityHeaders = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': 'sandbox; default-src \'none\'; base-uri \'none\'; form-action \'none\'; frame-ancestors \'self\'',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin'
}

const documentPolicy = 'sandbox; default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'; frame-ancestors \'self\''

function noStore(response: NextResponse) {
  for (const [name, value] of Object.entries(securityHeaders)) response.headers.set(name, value)
  return response
}

function disposition(name: string, inline: boolean) {
  const filename = Buffer.from(safeOriginalName(name), 'utf8').toString('utf8')
  const fallback = filename.replace(/[^\x20-\x7e]|["\\%]/g, '_')
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  let checkingAuth = true
  try {
    const userId = await userIdFromRequest(request)
    checkingAuth = false
    if (!userId) return noStore(unauthorized())
    const { id } = await context.params
    if (!z.uuid().safeParse(id).success) throw new HttpError('File not found.', 404)

    const result = await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const result = await client.query<{
        original_name: string
        markdown_path: string
        source_path: string | null
      }>(
        'SELECT original_name, markdown_path, source_path FROM user_files WHERE id = $1 AND user_id = $2',
        [id, userId]
      )
      const file = result.rows[0]
      if (!file) throw new HttpError('File not found.', 404)
      const presentation = originalPresentation(file.original_name, file.source_path)
      if (presentation.mode === 'none') throw new HttpError('Original file not found.', 404)
      const paths = ownedFilePaths(file, userId, id)
      if (!paths.source || path.extname(paths.source) !== path.extname(file.original_name).toLowerCase()) {
        throw new Error('Invalid stored source path')
      }
      await checkStoredDirectory(dataRoot(), false)
      await checkStoredDirectory(path.dirname(paths.source), false)
      const handle = await open(paths.source, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        if (!(await handle.stat()).isFile()) throw new Error('Invalid stored source file')
        return { bytes: await handle.readFile(), originalName: file.original_name, presentation }
      } finally {
        await handle.close()
      }
    })

    const inline = result.presentation.mode === 'preview' && request.nextUrl.searchParams.get('download') !== '1'
    const renderDocument = inline && ['text/html', 'application/xml'].includes(result.presentation.contentType ?? '')
    return new NextResponse(new Uint8Array(result.bytes), {
      headers: {
        ...securityHeaders,
        ...(renderDocument ? { 'Content-Security-Policy': documentPolicy } : {}),
        'Content-Type': inline ? result.presentation.contentType! : 'application/octet-stream',
        'Content-Disposition': disposition(result.originalName, inline)
      }
    })
  } catch (error) {
    if (!checkingAuth && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return noStore(apiError(new HttpError('The stored file is missing.', 404), 'File original'))
    }
    return noStore(apiError(error, 'File original'))
  }
}
