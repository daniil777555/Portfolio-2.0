import { NextRequest, NextResponse } from 'next/server'
import { apiError, HttpError, unauthorized } from '@/lib/api'
import { SESSION_COOKIE, secureCookieOptions, userIdFromRequest } from '@/lib/auth'
import { inTransaction } from '@/lib/db'
import { deleteAccountData } from '@/lib/delete-account'
import { appOrigin } from '@/lib/google'

export async function DELETE(request: NextRequest) {
  try {
    // Fail closed on missing, opaque, or cross-origin browser requests.
    if (request.headers.get('origin') !== new URL(appOrigin()).origin) {
      throw new HttpError('The request could not be completed. Refresh the page and try again.', 403)
    }
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const deleted = await inTransaction((client) => deleteAccountData(client, userId))
    if (!deleted) return unauthorized()
    const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
    response.cookies.set(SESSION_COOKIE, '', secureCookieOptions(0))
    response.cookies.set('cvai_docs_nonce', '', secureCookieOptions(0))
    response.cookies.set('cvai_google_nonce', '', secureCookieOptions(0))
    return response
  } catch (error) {
    return apiError(error, 'Account deletion')
  }
}
