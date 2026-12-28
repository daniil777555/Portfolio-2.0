'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import AppHeader from '@/components/AppHeader'
import { ChatDrawerProvider } from '@/components/chat/ChatDrawerContext'
import LoadingScreen from '@/components/LoadingScreen'
import { SessionProvider, useSession } from '@/components/useSession'

function WorkspaceLayoutContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { user, loading } = useSession()

  useEffect(() => {
    if (!loading && !user) router.replace('/auth')
  }, [loading, router, user])

  if (loading || !user) return <LoadingScreen />

  const isChat = pathname === '/chat' || pathname.startsWith('/chat/')

  return (
    <ChatDrawerProvider key={isChat ? 'chat' : 'other'}>
      <main className={`workspace ${isChat ? 'chat-workspace' : ''}`}>
        <AppHeader user={user} active={pathname === '/settings' ? 'settings' : 'chat'} />
        {children}
        <style jsx>{`
          .workspace {
            min-height: 100vh;
          }

          .chat-workspace {
            height: 100vh;
            height: 100dvh;
            min-height: 0;
            display: flex;
            flex-direction: column;
            overflow: hidden;
          }
        `}</style>
      </main>
    </ChatDrawerProvider>
  )
}

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <WorkspaceLayoutContent>{children}</WorkspaceLayoutContent>
    </SessionProvider>
  )
}
