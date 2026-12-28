'use client'

import { createContext, useContext, useRef, useState } from 'react'
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'

type ChatDrawerState = {
  open: boolean
  setOpen: Dispatch<SetStateAction<boolean>>
  buttonRef: RefObject<HTMLButtonElement | null>
}

const ChatDrawerContext = createContext<ChatDrawerState | null>(null)

export function ChatDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  return <ChatDrawerContext.Provider value={{ open, setOpen, buttonRef }}>{children}</ChatDrawerContext.Provider>
}

export function useChatDrawer() {
  const context = useContext(ChatDrawerContext)
  if (!context) throw new Error('useChatDrawer must be used within ChatDrawerProvider')
  return context
}
