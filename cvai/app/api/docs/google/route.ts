import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { apiError, unauthorized } from '@/lib/api'
import { userIdFromRequest, secureCookieOptions } from '@/lib/auth'
import { googleOAuthClient } from '@/lib/google'
import { createOAuthState } from '@/lib/security'

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const nonce = randomUUID()
    const state = await createOAuthState('docs', nonce, userId)
    const client = googleOAuthClient('/api/docs/google/callback')
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: true,
      scope: ['https://www.googleapis.com/auth/documents'],
      state
    })
    const response = NextResponse.redirect(url)
    response.cookies.set('cvai_docs_nonce', nonce, secureCookieOptions(600))
    return response
  } catch (error) {
    return apiError(error, 'Google Docs connection start')
  }
}
