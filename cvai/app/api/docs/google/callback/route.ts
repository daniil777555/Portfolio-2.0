import { NextRequest, NextResponse } from 'next/server'
import { apiError } from '@/lib/api'
import { userIdFromRequest, secureCookieOptions } from '@/lib/auth'
import { getPool } from '@/lib/db'
import { appOrigin, googleOAuthClient } from '@/lib/google'
import { decryptSecret, encryptSecret, readOAuthState } from '@/lib/security'

function docsRedirect(status: string): NextResponse {
  return NextResponse.redirect(new URL(`/settings?docs=${encodeURIComponent(status)}`, appOrigin()))
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const nonce = request.cookies.get('cvai_docs_nonce')?.value
  try {
    const currentUserId = await userIdFromRequest(request)
    if (!code || !state || !nonce || !currentUserId) return docsRedirect('connection-failed')
    const verifiedState = await readOAuthState(state, 'docs')
    if (!verifiedState || verifiedState.nonce !== nonce || verifiedState.userId !== currentUserId) {
      return docsRedirect('connection-failed')
    }

    const client = googleOAuthClient('/api/docs/google/callback')
    const { tokens } = await client.getToken(code)
    const existing = await getPool().query<{ tokens_encrypted: string }>(
      'SELECT tokens_encrypted FROM google_docs_connections WHERE user_id = $1',
      [currentUserId]
    )
    const previous = existing.rows[0]
      ? JSON.parse(decryptSecret(existing.rows[0].tokens_encrypted)) as Record<string, unknown>
      : {}
    const refreshToken = tokens.refresh_token || previous.refresh_token
    if (!refreshToken) return docsRedirect('consent-required')
    const storedTokens = { ...previous, ...tokens, refresh_token: refreshToken }
    await getPool().query(
      `INSERT INTO google_docs_connections (user_id, tokens_encrypted, scope)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE
       SET tokens_encrypted = EXCLUDED.tokens_encrypted, scope = EXCLUDED.scope, updated_at = now()`,
      [currentUserId, encryptSecret(JSON.stringify(storedTokens)), tokens.scope || 'https://www.googleapis.com/auth/documents']
    )

    const response = docsRedirect('connected')
    response.cookies.set('cvai_docs_nonce', '', secureCookieOptions(0))
    return response
  } catch (error) {
    return apiError(error, 'Google Docs connection callback')
  }
}
