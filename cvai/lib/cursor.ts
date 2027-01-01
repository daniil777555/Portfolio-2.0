import { HttpError } from '@/lib/api'

export type CursorKind = 'conversations' | 'messages' | 'files'

export type PageCursor = {
  at: string
  id: string
  role?: 'user' | 'assistant'
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const invalidCursor = () => new HttpError('Could not load this content. Please try again.', 400)

function isCursorTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !timestampPattern.test(value)) return false
  if (value.startsWith('0000-')) return false

  const parsed = Date.parse(`${value.slice(0, 19)}Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19)
}

export function encodeCursor(kind: CursorKind, cursor: PageCursor): string {
  const payload = kind === 'messages'
    ? { v: 1, k: kind, t: cursor.at, i: cursor.id, r: cursor.role }
    : { v: 1, k: kind, t: cursor.at, i: cursor.id }

  return Buffer.from(JSON.stringify(payload)).toString('base64url')
}

export function decodeCursor(value: string | null, kind: CursorKind): PageCursor | null {
  if (value === null) return null
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw invalidCursor()
  }

  let payload: unknown
  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) throw new Error('Invalid base64url')
    payload = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw invalidCursor()
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidCursor()
  }

  const candidate = payload as Record<string, unknown>
  const expectedKeys = kind === 'messages' ? ['v', 'k', 't', 'i', 'r'] : ['v', 'k', 't', 'i']
  if (Object.keys(candidate).sort().join(',') !== expectedKeys.sort().join(',') ||
      candidate.v !== 1 || candidate.k !== kind ||
      !isCursorTimestamp(candidate.t) || typeof candidate.i !== 'string' || !uuidPattern.test(candidate.i) ||
      (kind === 'messages' && candidate.r !== 'user' && candidate.r !== 'assistant')) {
    throw invalidCursor()
  }

  return {
    at: candidate.t,
    id: candidate.i,
    ...(kind === 'messages' ? { role: candidate.r as 'user' | 'assistant' } : {})
  }
}

export function cursorFromRequest(url: URL, kind: CursorKind): PageCursor | null {
  const values = url.searchParams.getAll('cursor')
  if (values.length > 1) throw invalidCursor()
  return decodeCursor(values[0] ?? null, kind)
}
