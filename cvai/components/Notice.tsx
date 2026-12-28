import type { ReactNode } from 'react'

export default function Notice({
  variant,
  children,
  role,
  marginTop = false
}: {
  variant: 'error' | 'success'
  children: ReactNode
  role: 'alert' | 'status'
  marginTop?: boolean
}) {
  return (
    <div className={`notice notice-${variant} ${marginTop ? 'notice-spaced' : ''}`} role={role}>
      {children}
      <style jsx>{`
        .notice {
          margin: 0 0 15px;
          padding: 10px 12px;
          border-radius: 7px;
          font-size: 12px;
          line-height: 1.5;
        }

        .notice-spaced {
          margin-top: 20px;
        }

        .notice-error {
          border: 1px solid #ecd2ce;
          background: #fff6f4;
          color: var(--red);
        }

        .notice-success {
          border: 1px solid #d3e6d7;
          background: #f1f8f1;
          color: #3d7152;
        }
      `}</style>
    </div>
  )
}
