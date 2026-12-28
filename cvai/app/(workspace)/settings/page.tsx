'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import LoadingScreen from '@/components/LoadingScreen'
import Notice from '@/components/Notice'
import WorkspaceFooter from '@/components/WorkspaceFooter'
import WorkspaceHeading from '@/components/WorkspaceHeading'
import DeleteAccountDialog from '@/components/settings/DeleteAccountDialog'
import GoogleDocsSettings from '@/components/settings/GoogleDocsSettings'
import UserMaterials from '@/components/settings/UserMaterials'
import type { SettingsState } from '@/components/types'
import { useSession } from '@/components/useSession'

function SettingsContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const docsResult = searchParams.get('docs')
  const { user, loading } = useSession()
  const [settings, setSettings] = useState<SettingsState | null>(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [notice] = useState(docsResult === 'connected' ? 'Google Docs is connected.' : '')
  const [error, setError] = useState(docsResult && docsResult !== 'connected'
    ? 'Google Docs connection failed. Check OAuth setup and try again.'
    : '')

  const fetchSettings = useCallback(async () => {
    const response = await fetch('/api/settings', { cache: 'no-store' })
    const data = await response.json() as SettingsState & { error?: string }
    if (!response.ok) throw new Error(data.error || 'Could not load settings.')
    return data
  }, [])

  useEffect(() => {
    if (docsResult) window.history.replaceState({}, '', '/settings')
  }, [docsResult])

  useEffect(() => {
    if (!user) return
    let active = true
    fetchSettings()
      .then((data) => {
        if (active) setSettings(data)
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load settings.')
      })
    return () => { active = false }
  }, [fetchSettings, user])

  async function deleteAccount() {
    setDeleting(true)
    setDeleteError('')
    try {
      const response = await fetch('/api/account', { method: 'DELETE' })
      if (!response.ok) {
        const data = await response.json() as { error?: string }
        throw new Error(data.error || 'Could not delete your account.')
      }
      router.replace('/auth')
    } catch (deleteError) {
      setDeleteError(deleteError instanceof Error ? deleteError.message : 'Could not delete your account.')
      setDeleting(false)
    }
  }

  if (loading || !user) return <LoadingScreen />

  return (
    <section className="settings-page">
      <WorkspaceHeading
        eyebrow="YOUR WORKSPACE"
        title="Settings"
        description="Manage Google Docs access and your CV materials."
      />
      {error && <Notice variant="error" role="alert">{error}</Notice>}
      {notice && <Notice variant="success" role="status">{notice}</Notice>}
      <div className="profile-card settings-profile">
        <span className="profile-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
        <div><strong>{user.name}</strong><span>Signed in with Google</span></div>
      </div>
      <div className="settings-grid">
        <div className="settings-column">
          <GoogleDocsSettings connected={Boolean(settings?.docsConnected)} />
          <div className="account-actions">
            <h2>Delete account</h2>
            <p>Permanently delete your CVai account and all its data. Your Google Docs remain in your Google account.</p>
            <button type="button" className="delete-account" onClick={() => {
              setDeleteError('')
              setDeleteDialogOpen(true)
            }}>
              Delete account
            </button>
          </div>
        </div>
        <UserMaterials />
      </div>
      {deleteDialogOpen && (
        <DeleteAccountDialog
          deleting={deleting}
          error={deleteError}
          onClose={() => setDeleteDialogOpen(false)}
          onConfirm={deleteAccount}
        />
      )}
      <WorkspaceFooter message="All your data and files are kept securely." />
      <style jsx>{`
        .settings-page {
          width: min(100% - 48px, 1080px);
          margin: 0 auto;
          padding: 54px 0 25px;
        }

        .settings-profile {
          margin: 0 0 24px;
        }

        .profile-card {
          display: flex;
          align-items: center;
          gap: 11px;
          margin-bottom: 22px;
          padding: 12px;
          border: 1px solid #e8ece5;
          border-radius: 8px;
          background: #fafbf8;
        }

        .profile-avatar {
          width: 33px;
          height: 33px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          background: #dcebe0;
          color: var(--green);
          font-family: Georgia, serif;
          font-size: 16px;
        }

        .profile-card strong,
        .profile-card span:not(.profile-avatar) {
          display: block;
        }

        .profile-card strong {
          font-size: 12px;
        }

        .profile-card div span {
          margin-top: 3px;
          color: #89928a;
          font-size: 12px;
        }

        .settings-grid {
          display: grid;
          grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
          gap: 24px;
          align-items: start;
        }

        .settings-column {
          min-width: 0;
          padding: 20px 22px;
          border: 1px solid #e4e8e0;
          border-radius: 12px;
          background: var(--paper);
          box-shadow: 0 10px 32px rgb(35 48 39 / 4%);
        }

        .ready-dot {
          background: #68a889 !important;
        }

        .account-actions {
          margin-top: 6px;
          padding-top: 18px;
          border-top: 1px solid #edf0ea;
        }

        .account-actions h2 {
          margin: 0;
          color: var(--ink);
          font-size: 13px;
          font-weight: 680;
        }

        .account-actions p {
          margin: 8px 0 12px;
          color: #78827b;
          font-size: 12px;
          line-height: 1.6;
        }

        .delete-account {
          min-height: 37px;
          padding: 0 13px;
          border: 1px solid #ecd2ce;
          border-radius: 7px;
          background: #fff6f4;
          color: var(--red);
          font-size: 12px;
          font-weight: 650;
          white-space: nowrap;
          cursor: pointer;
        }

        .delete-account:hover:not(:disabled) {
          background: #fce9e5;
        }

        .delete-account:disabled {
          opacity: .6;
          cursor: progress;
        }

        @media (max-width: 650px) {
          .settings-page {
            width: calc(100% - 28px);
            padding-top: 34px;
          }

          .settings-grid {
            grid-template-columns: minmax(0, 1fr);
            gap: 14px;
          }

          .settings-column {
            padding: 16px;
          }
        }
      `}</style>
    </section>
  )
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <SettingsContent />
    </Suspense>
  )
}
