'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Brand from '@/components/Brand'
import { useChatDrawer } from '@/components/chat/ChatDrawerContext'
import type { User } from '@/components/types'

export default function AppHeader({ user, active }: { user: User, active: 'chat' | 'settings' }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [error, setError] = useState('')
  const { open, setOpen, buttonRef } = useChatDrawer()
  const logout = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('Sign out failed.')
    },
    onSuccess: () => {
      queryClient.clear()
      router.replace('/auth')
    }
  })

  function logOut() {
    setError('')
    logout.mutate(undefined, {
      onError: () => setError('Could not log out. Please try again.')
    })
  }

  return (
    <header className="topbar">
      <Brand />
      <nav className="topbar-nav" aria-label="Main navigation">
        {active === 'chat' && (
          <button ref={buttonRef} type="button" className="drawer-toggle" onClick={() => setOpen(true)} aria-expanded={open} aria-controls="conversation-drawer" aria-label="Open conversations">
            <span aria-hidden="true">☰</span>
          </button>
        )}
        <Link className={active === 'chat' ? 'active' : ''} href="/chat">Chat</Link>
        <Link className={active === 'settings' ? 'active' : ''} href="/settings">Settings</Link>
      </nav>
      <div className="topbar-actions">
        <span className="user-chip"><span className="online-dot" />{user.name}</span>
        <button className="logout-button" onClick={logOut} disabled={logout.isPending}>
          {logout.isPending ? 'Logging out...' : 'Log out'}
        </button>
      </div>
      {error && <span className="header-error" role="alert">{error}</span>}
      <style jsx>{`
        .topbar {
          position: sticky;
          top: 0;
          z-index: 10;
          height: 76px;
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 max(6vw, 28px);
          border-bottom: 1px solid #e8ebe4;
          background: rgb(255 254 250);
        }

        .topbar-nav {
          display: flex;
          align-items: center;
          gap: 5px;
          height: 100%;
        }

        .drawer-toggle {
          display: none;
        }

        .topbar-nav :global(a) {
          display: inline-flex;
          align-items: center;
          height: 34px;
          padding: 0 12px;
          border-radius: 6px;
          color: #77827a;
          font-size: 12px;
          transition: background .15s, color .15s;
        }

        .topbar-nav :global(a:hover),
        .topbar-nav :global(a.active) {
          background: #edf4ed;
          color: var(--green);
        }

        .topbar-nav :global(a.active) {
          font-weight: 680;
        }

        .topbar-actions {
          display: flex;
          align-items: center;
          gap: 17px;
        }

        .user-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          color: #647068;
          font-size: 12px;
        }

        .online-dot {
          width: 7px;
          height: 7px;
          display: inline-block;
          border-radius: 50%;
          background: #68a889;
        }

        .logout-button {
          padding: 9px 0 9px 2px;
          border: 0;
          background: transparent;
          color: #6f7972;
          font-size: 12px;
          cursor: pointer;
        }

        .logout-button:hover {
          color: var(--green);
        }

        .header-error {
          position: absolute;
          top: 100%;
          right: 6vw;
          z-index: 2;
          padding: 8px 11px;
          border: 1px solid #ecd2ce;
          border-radius: 0 0 6px 6px;
          background: #fff6f4;
          color: var(--red);
          font-size: 12px;
        }

        @media (max-width: 650px) {
          .topbar {
            height: 105px;
            padding: 0 18px 41px;
          }

          .topbar-nav {
            position: absolute;
            bottom: 0;
            left: 0;
            z-index: 1;
            width: 100%;
            height: 41px;
            justify-content: center;
            border-bottom: 1px solid #e8ebe4;
            background: #fffefa;
          }

          .topbar-nav :global(a) {
            height: 31px;
          }

          .drawer-toggle {
            position: absolute;
            top: 50%;
            left: 12px;
            display: grid;
            place-items: center;
            width: 38px;
            height: 31px;
            padding: 0;
            border: 0;
            border-radius: 6px;
            background: transparent;
            color: var(--green);
            font-size: 20px;
            cursor: pointer;
            transform: translateY(-50%);
          }

          .topbar-actions {
            gap: 11px;
          }

          .user-chip {
            max-width: 112px;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
          }

          .header-error {
            right: 14px;
          }
        }
      `}</style>
    </header>
  )
}
