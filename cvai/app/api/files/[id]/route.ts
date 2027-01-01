import { randomUUID } from 'node:crypto'
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { inTransaction, lockUser } from '@/lib/db'
import { UserFileEntity } from '@/lib/entities/user-file'
import { checkStoredDirectory, dataRoot, isEditableMaterial, ownedFilePaths, storedFilePath } from '@/lib/files'
import { appOrigin } from '@/lib/google'
import { getOrmDataSource } from '@/lib/orm'

const idSchema = z.uuid()
const markdownSchema = z.object({
  markdown: z.string().refine((value) => Buffer.from(value, 'utf8').toString('utf8') === value)
})

type FilePaths = { markdown_path: string, source_path: string | null }
type RouteContext = { params: Promise<{ id: string }> }

function requireSameOrigin(request: NextRequest) {
  if (request.headers.get('origin') !== new URL(appOrigin()).origin) {
    throw new HttpError('The request could not be completed. Refresh the page and try again.', 403)
  }
}

async function removeIfPresent(filename: string) {
  try {
    await unlink(filename)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function replaceMarkdown(filename: string, markdown: string) {
  await checkStoredDirectory(dataRoot(), false)
  await checkStoredDirectory(path.dirname(filename), false)
  const info = await lstat(filename)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid stored markdown file')

  const temporary = path.join(path.dirname(filename), `.${randomUUID()}.tmp`)
  const handle = await open(temporary, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(markdown, 'utf8')
    } finally {
      await handle.close()
    }
    await rename(temporary, filename)
  } catch (error) {
    try {
      await removeIfPresent(temporary)
    } catch {
      console.error('Temporary markdown cleanup failed')
    }
    throw error
  }
}

export async function GET(
  request: NextRequest,
  context: RouteContext
) {
  let checkingAuth = true
  try {
    const userId = await userIdFromRequest(request)
    checkingAuth = false
    if (!userId) return unauthorized()
    const { id } = await context.params
    if (!idSchema.safeParse(id).success) throw new HttpError('File not found.', 404)
    const dataSource = await getOrmDataSource()
    const file = await dataSource
      .getRepository(UserFileEntity)
      .findOne({
        select: { originalName: true, kind: true, markdownPath: true },
        where: { id, userId }
      })
    if (!file) throw new HttpError('File not found.', 404)
    const markdown = await readFile(storedFilePath(file.markdownPath), 'utf8')
    return NextResponse.json({
      id,
      originalName: file.originalName,
      kind: file.kind,
      markdown
    })
  } catch (error) {
    if (!checkingAuth && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return apiError(new HttpError('The stored file is missing.', 404), 'File preview')
    }
    return apiError(error, 'File preview')
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    requireSameOrigin(request)
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const { id } = await context.params
    if (!idSchema.safeParse(id).success) throw new HttpError('File not found.', 404)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      throw new HttpError('Could not save your changes. Please check the text and try again.', 400)
    }
    const parsed = markdownSchema.safeParse(body)
    if (!parsed.success) throw new HttpError('Could not save your changes. Please check the text and try again.', 400)

    await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const result = await client.query<FilePaths & { original_name: string }>(
        'SELECT markdown_path, source_path, original_name FROM user_files WHERE id = $1 AND user_id = $2',
        [id, userId]
      )
      const file = result.rows[0]
      if (!file) throw new HttpError('File not found.', 404)
      if (!isEditableMaterial(file.original_name)) throw new HttpError('This file cannot be edited.', 403)
      const paths = ownedFilePaths(file, userId, id)
      await replaceMarkdown(paths.markdown, parsed.data.markdown)
    })
    return NextResponse.json({ markdown: parsed.data.markdown }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return apiError(error, 'File edit')
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    requireSameOrigin(request)
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const { id } = await context.params
    if (!idSchema.safeParse(id).success) throw new HttpError('File not found.', 404)

    await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const result = await client.query<FilePaths>(
        'SELECT markdown_path, source_path FROM user_files WHERE id = $1 AND user_id = $2',
        [id, userId]
      )
      const file = result.rows[0]
      if (!file) throw new HttpError('File not found.', 404)
      const paths = ownedFilePaths(file, userId, id)
      await checkStoredDirectory(dataRoot(), true)
      await checkStoredDirectory(path.dirname(paths.markdown), true)
      if (paths.source !== null) await removeIfPresent(paths.source)
      await removeIfPresent(paths.markdown)
      await client.query('DELETE FROM user_files WHERE id = $1 AND user_id = $2', [id, userId])
    })
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return apiError(error, 'File deletion')
  }
}
