'use client'

import { createContext, useCallback, useContext, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Toast, ToastViewport } from '@/components/Toast'

type NotificationVariant = 'error' | 'success' | 'info'
type Notification = { id: number, variant: NotificationVariant, message: string }
type Notify = (variant: NotificationVariant, message: string) => void

const NotificationContext = createContext<Notify | null>(null)

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const nextNotificationId = useRef(0)
  const notify = useCallback<Notify>((variant, message) => {
    const id = nextNotificationId.current++
    setNotifications((current) => [...current, { id, variant, message }])
  }, [])
  const notification = notifications[0]

  return (
    <NotificationContext.Provider value={notify}>
      {children}
      <ToastViewport>
        {notification && <Toast key={notification.id} variant={notification.variant} duration={5000} onDismiss={() => setNotifications((current) => current.filter((item) => item.id !== notification.id))}>
          {notification.message}
        </Toast>}
      </ToastViewport>
    </NotificationContext.Provider>
  )
}

export function useNotification() {
  const notify = useContext(NotificationContext)
  if (!notify) throw new Error('useNotification must be used within NotificationProvider')
  return notify
}
