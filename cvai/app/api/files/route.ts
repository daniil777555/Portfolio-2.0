import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { ALLOWED_EXTENSIONS, convertUpload, isEditableMaterial, materialMetadata, MAX_UPLOAD_BYTES, safeOriginalName } from '@/lib/files'
import { getPool, inTransaction, lockUser } from '@/lib/db'
import path from 'node:path'

const kindSchema = z.enum(['source', 'instruction'])

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const result = await getPool().query<{ id: string, originalName: string, kind: string, createdAt: Date, source_path: string | null }>(
      `SELECT id, original_name AS "originalName", kind, created_at AS "createdAt", source_path
       FROM user_files WHERE user_id = $1 AND kind <> 'draft' ORDER BY created_at DESC LIMIT 100`,
      [userId]
    )
    const files = result.rows.map(({ source_path, ...file }) => ({
      ...file, ...materialMetadata(file.id, file.originalName, source_path)
    }))
    return NextResponse.json({ files }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return apiError(error, 'File list')
  }
}

export async function POST(request: NextRequest) {
  const paths: { source: string | null, markdown: string | null } = { source: null, markdown: null }
  let checkingAuth = true
  try {
    const userId = await userIdFromRequest(request)
    checkingAuth = false
    if (!userId) return unauthorized()
    const form = await request.formData()
    const file = form.get('file')
    const kind = kindSchema.safeParse(form.get('kind') || 'source')
    if (!(file instanceof File) || !kind.success) throw new HttpError('Choose a supported file and file category.', 400)
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      throw new HttpError('Files must be between 1 byte and 15 MB.', 400)
    }
    const originalName = safeOriginalName(file.name)
    if (!ALLOWED_EXTENSIONS.has(path.extname(originalName).toLowerCase())) {
      throw new HttpError('This file type is not supported.', 400)
    }

    const id = randomUUID()
    const bytes = Buffer.from(await file.arrayBuffer())
    if (isEditableMaterial(originalName) && !Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)) {
      throw new HttpError('Text files must use UTF-8 encoding.', 400)
    }
    const converted = await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const converted = await convertUpload(userId, id, originalName, bytes)
      paths.source = converted.sourcePath
      paths.markdown = converted.markdownPath
      await client.query(
        `INSERT INTO user_files (id, user_id, original_name, kind, markdown_path, source_path)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, userId, originalName, kind.data, paths.markdown, paths.source]
      )
      return converted
    })
    return NextResponse.json({
      file: { id, originalName, kind: kind.data, ...materialMetadata(id, originalName, paths.source) },
      preview: converted.markdown
    }, { status: 201 })
  } catch (error) {
    if (paths.source || paths.markdown) {
      const { unlink } = await import('node:fs/promises')
      const { storedFilePath } = await import('@/lib/files')
      const cleanup = await Promise.allSettled(
        [paths.source, paths.markdown].filter((value): value is string => value !== null)
          .map((value) => unlink(storedFilePath(value)))
      )
      if (cleanup.some((result) => result.status === 'rejected' && (result.reason as NodeJS.ErrnoException).code !== 'ENOENT')) {
        console.error('Uploaded file cleanup failed')
      }
    }
    if (!checkingAuth && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return apiError(new HttpError('MarkItDown is not installed. Install it with `pip install -r requirements.txt`.', 503), 'File conversion')
    }
    return apiError(error, 'File upload')
  }
}
