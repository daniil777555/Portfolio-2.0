import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { apiError } from '@/lib/api'
import { secureCookieOptions } from '@/lib/auth'
import { googleOAuthClient } from '@/lib/google'
import { createOAuthState } from '@/lib/security'

export async function GET() {
  try {
    const nonce = randomUUID()
    const state = await createOAuthState('login', nonce)
    const client = googleOAuthClient('/api/auth/google/callback')
    const url = client.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email', 'profile'],
      state,
      prompt: 'select_account'
    })
    const response = NextResponse.redirect(url)
    response.cookies.set('cvai_google_nonce', nonce, secureCookieOptions(600))
    return response
  } catch (error) {
    return apiError(error, 'Google sign-in start')
  }
}
