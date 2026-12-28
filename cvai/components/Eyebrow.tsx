import type { ReactNode } from 'react'

export default function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div className="eyebrow">
      {children}
      <style jsx>{`
        .eyebrow {
          color: #78877c;
          font-size: 12px;
          font-weight: 760;
          letter-spacing: 1.65px;
        }
      `}</style>
    </div>
  )
}
