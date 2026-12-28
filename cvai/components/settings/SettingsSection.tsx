import type { ReactNode } from 'react'

export default function SettingsSection({
  number,
  title,
  description,
  children,
  panel = false,
  flushTop = false
}: {
  number: string
  title: string
  description: string
  children: ReactNode
  panel?: boolean
  flushTop?: boolean
}) {
  return (
    <section className={`settings-section ${panel ? 'materials-section' : ''} ${flushTop ? 'flush-top' : ''}`}>
      <div className="section-heading">
        <span className="section-number">{number}</span>
        <div>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
      </div>
      {children}
      <style jsx>{`
        .settings-section {
          padding: 20px 0;
          border-top: 1px solid #edf0ea;
        }

        .flush-top {
          padding-top: 0;
          padding-bottom: 14px;
          border-top: 0;
        }

        .section-heading {
          display: flex;
          gap: 11px;
          margin-bottom: 17px;
        }

        .section-number {
          color: #8aa393;
          font-family: Georgia, serif;
          font-size: 12px;
        }

        h3 {
          margin: 0 0 4px;
          font-family: Georgia, serif;
          font-size: 17px;
          font-weight: 400;
        }

        p {
          max-width: 300px;
          margin: 0;
          color: #849087;
          font-size: 12px;
          line-height: 1.6;
        }

        .materials-section {
          min-width: 0;
          padding: 20px 22px;
          border: 1px solid #e4e8e0;
          border-radius: 12px;
          background: var(--paper);
          box-shadow: 0 10px 32px rgb(35 48 39 / 4%);
        }

        .materials-section .section-heading {
          margin-bottom: 19px;
        }

        @media (max-width: 650px) {
          .materials-section {
            padding: 16px;
          }
        }
      `}</style>
    </section>
  )
}
