import type { ReactNode } from 'react'
import ChatWorkspace from '@/components/chat/ChatWorkspace'

export default function ChatLayout({ children }: { children: ReactNode }) {
  return <><ChatWorkspace />{children}</>
}
