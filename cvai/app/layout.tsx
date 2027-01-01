import type { Metadata } from 'next'
import { NotificationProvider } from '@/components/NotificationContext'
import QueryProvider from '@/components/QueryProvider'
import './globals.css'

export const metadata: Metadata = {
  title: 'CVai — your CV writing studio',
  description: 'A private workspace to write and refine your CV with AI.'
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <QueryProvider>
          <NotificationProvider>
            {children}
          </NotificationProvider>
        </QueryProvider>
      </body>
    </html>
  )
}
