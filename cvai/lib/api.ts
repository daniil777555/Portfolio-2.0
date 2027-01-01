import { NextResponse } from 'next/server'
import { appOrigin } from '@/lib/google'

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export function apiError(error: unknown, operation: string): NextResponse {
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  const errorType = error instanceof Error ? error.name : 'UnknownError'
  console.error(`${operation} failed (${errorType})`)
  return NextResponse.json({ error: 'The request could not be completed.' }, { status: 500 })
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 })
}

export function noStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store')
  return response
}

export function requireSameOrigin(request: Request): void {
  if (request.headers.get('origin') !== new URL(appOrigin()).origin) {
    throw new HttpError('The request could not be completed. Refresh the page and try again.', 403)
  }
}
