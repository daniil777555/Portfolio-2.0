import SettingsSection from '@/components/settings/SettingsSection'

export default function GoogleDocsSettings({ connected }: { connected: boolean }) {
  return (
    <SettingsSection
      number="01"
      title="Google Docs"
      description="Connect separately to export a draft as a Google Doc."
      flushTop
    >
      <div className="connection-row">
        <span className="connection-icon">G</span>
        <div><strong>Google Docs</strong><small>{connected ? 'Connected' : 'Not connected'}</small></div>
        <a className="text-button" href="/api/docs/google">{connected ? 'Reconnect' : 'Connect'}</a>
      </div>
      <style jsx>{`
        .connection-row {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 11px;
          border: 1px solid #e7ebe4;
          border-radius: 7px;
        }

        .connection-icon {
          width: 28px;
          height: 28px;
          display: grid;
          place-items: center;
          border: 1px solid #e4e8e1;
          border-radius: 7px;
          background: white;
          color: #4285f4;
          font-size: 13px;
          font-weight: 700;
        }

        .connection-row div {
          display: grid;
          gap: 3px;
        }

        .connection-row strong {
          font-size: 12px;
        }

        .connection-row small {
          color: #8b958d;
          font-size: 12px;
        }

        .text-button {
          margin-left: auto;
          color: var(--green);
          font-size: 12px;
          font-weight: 700;
        }

        .text-button:hover {
          text-decoration: underline;
        }
      `}</style>
    </SettingsSection>
  )
}
