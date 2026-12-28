'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import Brand from '@/components/Brand'
import Eyebrow from '@/components/Eyebrow'
import LoadingScreen from '@/components/LoadingScreen'
import Notice from '@/components/Notice'
import type { User } from '@/components/types'

export default function LoginPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const params = new URLSearchParams(window.location.search)
    const authError = params.get('authError')
    if (authError) window.history.replaceState({}, '', '/auth')

    fetch('/api/auth/session', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Session check failed')
        return response.json() as Promise<{ user: User | null }>
      })
      .then((data) => {
        if (!active) return
        if (data.user) {
          router.replace('/chat')
          return
        }
        if (authError) {
          setError(authError === 'oauth-state'
            ? 'Google sign-in expired. Please try again.'
            : 'Google sign-in could not be completed. Check your OAuth configuration.')
        }
      })
      .catch(() => {
        if (active) setError('Could not check your sign-in. Refresh the page to try again.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => { active = false }
  }, [router])

  if (loading) return <LoadingScreen />

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-11 [background:var(--auth-background)]">
      <Brand variant="auth" className="mb-10" />
      <section className="w-full max-w-124 rounded-card border border-line bg-paper/90 px-7 py-10 shadow-card sm:px-14 sm:py-12">
        <Eyebrow>YOUR NEXT CHAPTER STARTS HERE</Eyebrow>
        <h1 className="mt-4 mb-4 font-serif text-[clamp(2.7rem,7vw,3.625rem)] font-normal leading-[.99] tracking-[-2.7px] text-ink">
          A CV that sounds<br />like <em className="text-brand not-italic">you.</em>
        </h1>
        <p className="max-w-84 text-[13px] leading-[1.8] text-muted">
          Bring your experience, add your direction, and shape a resume you feel confident sharing.
        </p>
        {error && <Notice variant="error" role="alert" marginTop>{error}</Notice>}
        <a
          className="mt-7 flex h-13.25 w-full items-center justify-center gap-3 whitespace-nowrap rounded-button border border-[#dfe4dc] bg-white px-4 text-[12px] font-semibold text-ink transition-[box-shadow,border-color] duration-200 hover:border-[#b7c9bc] hover:shadow-[0_5px_16px_rgb(27_55_38/0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          href="/api/auth/google"
        >
          <Image src="/google-g.svg" alt="" width={20} height={20} unoptimized className="shrink-0" />
          <span>Continue with Google</span>
        </a>
        <p className="mt-5 text-center text-[12px] leading-relaxed text-muted">
          Your documents stay private to your account.
        </p>
      </section>
      <footer className="mt-5 flex w-full max-w-124 justify-between text-[12px] text-muted/80">
        <span className="font-bold tracking-[1.5px]">CVai</span>
        <span>Make your next move count.</span>
      </footer>
    </main>
  )
}
