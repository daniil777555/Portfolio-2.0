'use client'

import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, type ReactNode } from 'react'
import type { User } from '@/components/types'

type SessionState = { user: User | null, loading: boolean, error: string }

const SessionContext = createContext<SessionState | null>(null)

function useSessionRequest(enabled: boolean) {
  const query = useQuery({
    queryKey: ['session'],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/auth/session', { cache: 'no-store', signal })
      if (!response.ok) throw new Error('Could not check your sign-in. Refresh the page to try again.')
      return response.json() as Promise<{ user: User | null }>
    }
  })

  return {
    user: query.isError ? null : query.data?.user ?? null,
    loading: query.isPending || query.isFetching,
    error: query.isError ? 'Could not check your sign-in. Refresh the page to try again.' : ''
  }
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
