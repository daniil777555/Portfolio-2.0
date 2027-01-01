import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { FileRecord } from '@/components/types'
import { fetchForUser, readJsonForUser } from '@/lib/client-request'

export type MaterialsPage = { files: FileRecord[], nextCursor: string | null }

// Each full-content request gets its own key, so it can never join an obsolete one.
let contentRequest = 0

export function readError(value: unknown): string {
  if (value && typeof value === 'object' && 'error' in value && typeof value.error === 'string') {
    return value.error
  }
  return 'Something went wrong. Please try again.'
}

function isFileRecord(value: unknown): value is FileRecord {
  if (!value || typeof value !== 'object') return false
  const file = value as Partial<FileRecord>
  return typeof file.id === 'string' &&
    typeof file.originalName === 'string' &&
    typeof file.kind === 'string' &&
    typeof file.editable === 'boolean' &&
    Boolean(file.original) && typeof file.original === 'object'
}

async function requestJson(url: string, init: RequestInit) {
  const response = await fetchForUser(url, init)
  const data = await readJsonForUser(response, init.signal)
  const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  return { ok: response.ok, body }
}

export const materialsQueryOptions = infiniteQueryOptions({
  queryKey: ['files', 'list'],
  queryFn: async ({ pageParam, signal }): Promise<MaterialsPage> => {
    const url = pageParam === null ? '/api/files' : `/api/files?cursor=${encodeURIComponent(pageParam)}`
    const { ok, body } = await requestJson(url, { cache: 'no-store', signal })
    if (!ok) throw new Error(readError(body))
    const { files, nextCursor } = body
    if (!Array.isArray(files) || !files.every(isFileRecord) || (nextCursor !== null && typeof nextCursor !== 'string')) {
      throw new Error('Could not load your files.')
    }
    return { files, nextCursor }
  },
  initialPageParam: null as string | null,
  getNextPageParam: (lastPage) => lastPage.nextCursor,
  // Every visit starts again from a fresh first page.
  gcTime: 0
})

export function fileContentQueryOptions(id: string) {
  return queryOptions({
    queryKey: ['files', 'content', id, ++contentRequest],
    queryFn: async ({ signal }) => {
      const { ok, body } = await requestJson(`/api/files/${id}`, { cache: 'no-store', signal })
      if (!ok) throw new Error(readError(body))
      if (typeof body.markdown !== 'string') throw new Error('The file preview was missing.')
      return body.markdown
    },
    retry: false,
    gcTime: 0
  })
}

export async function uploadMaterial({ file, kind }: { file: File, kind: 'source' | 'instruction' }) {
  const form = new FormData()
  form.set('file', file)
  form.set('kind', kind)
  const { ok, body } = await requestJson('/api/files', { method: 'POST', body: form })
  if (!ok || !isFileRecord(body.file)) throw new Error(readError(body))
  return { file: body.file, preview: typeof body.preview === 'string' ? body.preview : null }
}

export async function createInstruction(content: string): Promise<FileRecord> {
  const { ok, body } = await requestJson('/api/instructions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  })
  if (!ok || typeof body.id !== 'string' || !body.id) throw new Error(readError(body))
  return {
    id: body.id,
    originalName: 'Writing instructions.md',
    kind: 'instruction',
    editable: true,
    original: { mode: 'none', contentType: null, url: null }
  }
}

export async function saveMarkdown({ id, markdown }: { id: string, markdown: string }) {
  const { ok, body } = await requestJson(`/api/files/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ markdown })
  })
  if (!ok || typeof body.markdown !== 'string') throw new Error(readError(body))
  return body.markdown
}

export async function deleteMaterial(id: string) {
  const { ok, body } = await requestJson(`/api/files/${id}`, { method: 'DELETE' })
  if (!ok || body.ok !== true) throw new Error(readError(body))
}

// Files added in this visit stay at the front; deleted files never return from a late page.
export function mergeMaterials(
  added: FileRecord[],
  pages: MaterialsPage[],
  deletedIds: ReadonlySet<string>
): FileRecord[] {
  const seen = new Set(deletedIds)
  return [...added, ...pages.flatMap((page) => page.files)].filter((file) => {
    if (seen.has(file.id)) return false
    seen.add(file.id)
    return true
  })
}
