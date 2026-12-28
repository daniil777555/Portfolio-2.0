import { NextRequest, NextResponse } from 'next/server'
import { apiError } from '@/lib/api'
import { SESSION_COOKIE, SESSION_MAX_AGE, secureCookieOptions } from '@/lib/auth'
import { getPool } from '@/lib/db'
import { appOrigin, googleOAuthClient } from '@/lib/google'
import { createSessionToken, readOAuthState } from '@/lib/security'

function failedLogin(code: string): NextResponse {
  return NextResponse.redirect(new URL(`/auth?authError=${encodeURIComponent(code)}`, appOrigin()))
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const nonceCookie = request.cookies.get('cvai_google_nonce')?.value
  if (!code || !state || !nonceCookie) return failedLogin('oauth-state')

  try {
    const verifiedState = await readOAuthState(state, 'login')
    if (!verifiedState || verifiedState.nonce !== nonceCookie) return failedLogin('oauth-state')

    const client = googleOAuthClient('/api/auth/google/callback')
    const { tokens } = await client.getToken(code)
    if (!tokens.id_token) return failedLogin('oauth-token')
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID
    })
    const profile = ticket.getPayload()
    if (!profile?.sub || !profile.email || profile.email_verified !== true) {
      return failedLogin('google-profile')
    }

    const result = await getPool().query<{ id: string }>(
      `INSERT INTO users (google_sub, email, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (google_sub) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name, updated_at = now()
       RETURNING id`,
      [profile.sub, profile.email, profile.name || profile.email]
    )
    const userId = result.rows[0]?.id
    if (!userId) throw new Error('Google account could not be saved')

    const response = NextResponse.redirect(new URL('/chat', appOrigin()))
    response.cookies.set(SESSION_COOKIE, await createSessionToken(userId), secureCookieOptions(SESSION_MAX_AGE))
    response.cookies.set('cvai_google_nonce', '', secureCookieOptions(0))
    return response
  } catch (error) {
    return apiError(error, 'Google sign-in callback')
  }
}
