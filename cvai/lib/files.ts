import { randomUUID } from 'node:crypto'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'

const execFile = promisify(execFileCallback)
const MAX_SOURCE_CHARS = 32_000

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
export const ALLOWED_EXTENSIONS = new Set([
  '.txt', '.md', '.pdf', '.docx', '.pptx', '.xlsx', '.csv', '.html', '.htm', '.json', '.xml'
])

export function isEditableMaterial(originalName: string): boolean {
  return ['.txt', '.md'].includes(path.extname(originalName).toLowerCase())
}

export function originalPresentation(originalName: string, sourcePath: string | null): {
  mode: 'none' | 'preview' | 'download'
  contentType: string | null
} {
  if (!sourcePath || isEditableMaterial(originalName)) return { mode: 'none', contentType: null }
  const extension = path.extname(originalName).toLowerCase()
  if (extension === '.pdf') return { mode: 'preview', contentType: 'application/pdf' }
  if (extension === '.json') return { mode: 'preview', contentType: 'application/json; charset=utf-8' }
  if (extension === '.html' || extension === '.htm') return { mode: 'preview', contentType: 'text/html' }
  if (extension === '.xml') return { mode: 'preview', contentType: 'application/xml' }
  if (extension === '.csv') return { mode: 'preview', contentType: 'text/plain; charset=utf-8' }
  return { mode: 'download', contentType: 'application/octet-stream' }
}

export function materialMetadata(id: string, originalName: string, sourcePath: string | null) {
  const presentation = originalPresentation(originalName, sourcePath)
  return {
    editable: isEditableMaterial(originalName),
    original: {
      mode: presentation.mode,
      contentType: presentation.contentType,
      url: presentation.mode === 'none' ? null : `/api/files/${encodeURIComponent(id)}/original`
    }
  }
}

export function safeOriginalName(name: string): string {
  const basename = path.basename(name.replace(/\\/g, '/'))
  const cleaned = basename.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200)
  return cleaned || 'uploaded-file'
}

export function dataRoot(): string {
  return path.join(process.cwd(), 'data')
}

export function storedFilePath(relativePath: string): string {
  const root = dataRoot()
  const resolved = path.join(root, relativePath)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('Stored file path is invalid')
  }
  return resolved
}

export function ownedFilePaths(
  file: { markdown_path: string, source_path: string | null },
  userId: string,
  id: string
) {
  const markdown = path.join(userId, `${id.toLowerCase()}.md`)
  if (file.markdown_path !== markdown) throw new Error('Invalid stored markdown path')
  if (file.source_path !== null) {
    const extension = path.extname(file.source_path)
    if (!ALLOWED_EXTENSIONS.has(extension) ||
        file.source_path !== path.join(userId, `${id.toLowerCase()}.source${extension}`)) {
      throw new Error('Invalid stored source path')
    }
  }
  return {
    markdown: storedFilePath(file.markdown_path),
    source: file.source_path === null ? null : storedFilePath(file.source_path)
  }
}

export async function checkStoredDirectory(directory: string, allowMissing: boolean) {
  try {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid file directory')
  } catch (error) {
    if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}

export function newStoredFileId(): string {
  return randomUUID()
}

export async function storeMarkdown(
  userId: string,
  fileId: string,
  content: string
): Promise<{ markdownPath: string, absolutePath: string }> {
  const markdownPath = path.join(userId, `${fileId}.md`)
  const absolutePath = storedFilePath(markdownPath)
  await mkdir(path.dirname(absolutePath), { recursive: true, mode: 0o700 })
  await writeFile(absolutePath, content, { encoding: 'utf8', mode: 0o600 })
  return { markdownPath, absolutePath }
}

export async function convertUpload(
  userId: string,
  fileId: string,
  originalName: string,
  bytes: Buffer
): Promise<{ markdownPath: string, sourcePath: string | null, markdown: string }> {
  const extension = path.extname(originalName).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error('Unsupported file type')
  if (bytes.length > MAX_UPLOAD_BYTES) throw new Error('File exceeds the 15 MB upload limit')

  const relativeDirectory = userId
  const sourcePath = path.join(relativeDirectory, `${fileId}.source${extension}`)
  const absoluteSourcePath = storedFilePath(sourcePath)
  const markdownPath = path.join(relativeDirectory, `${fileId}.md`)
  const absoluteMarkdownPath = storedFilePath(markdownPath)

  try {
    await mkdir(path.dirname(absoluteSourcePath), { recursive: true, mode: 0o700 })
    if (isEditableMaterial(originalName)) {
      const markdown = bytes.toString('utf8')
      await writeFile(absoluteMarkdownPath, markdown, { encoding: 'utf8', mode: 0o600 })
      return { markdownPath, sourcePath: null, markdown: markdown.slice(0, MAX_SOURCE_CHARS) }
    }

    await writeFile(absoluteSourcePath, bytes, { mode: 0o600 })
    await execFile('markitdown', [absoluteSourcePath, '-o', absoluteMarkdownPath], {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true
    })
    const markdown = (await readFile(absoluteMarkdownPath, 'utf8')).slice(0, MAX_SOURCE_CHARS)
    return { markdownPath, sourcePath, markdown }
  } catch (error) {
    const cleanupPaths = isEditableMaterial(originalName)
      ? [absoluteMarkdownPath]
      : [absoluteSourcePath, absoluteMarkdownPath]
    const cleanup = await Promise.allSettled(cleanupPaths.map((filename) => unlink(filename)))
    if (cleanup.some((result) => result.status === 'rejected' && (result.reason as NodeJS.ErrnoException).code !== 'ENOENT')) {
      console.error('Converted upload cleanup failed')
    }
    throw error
  }
}
