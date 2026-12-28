import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SESSION_COOKIE } from '@/lib/auth'
import { readSessionToken } from '@/lib/security'

export default async function IndexPage() {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE)?.value
  const userId = token ? await readSessionToken(token) : null
  redirect(userId ? '/chat' : '/auth')
}
