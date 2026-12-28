'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { User } from '@/components/types'

type SessionState = { user: User | null, loading: boolean, error: string }

const SessionContext = createContext<SessionState | null>(null)

function useSessionRequest(enabled: boolean) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!enabled) return
    let active = true
    fetch('/api/auth/session', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not check your sign-in.')
        return response.json() as Promise<{ user: User | null }>
      })
      .then((data) => {
        if (!active) return
        setUser(data.user)
      })
      .catch(() => {
        if (active) setError('Could not check your sign-in. Refresh the page to try again.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => { active = false }
  }, [enabled])

  return { user, loading, error }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSessionRequest(true)
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  )
}

export function useSession() {
  const context = useContext(SessionContext)
  const localSession = useSessionRequest(context === null)
  return context ?? localSession
}
