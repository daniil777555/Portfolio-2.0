import { OAuth2Client } from 'google-auth-library'

export function appOrigin(): string {
  return process.env.APP_ORIGIN || 'http://localhost:3000'
}

export function googleOAuthClient(redirectPath: string): OAuth2Client {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.')
  }
  return new OAuth2Client(clientId, clientSecret, new URL(redirectPath, appOrigin()).toString())
}
