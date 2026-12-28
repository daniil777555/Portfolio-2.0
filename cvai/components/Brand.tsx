import Link from 'next/link'

export default function Brand({
  variant = 'header',
  className = ''
}: {
  variant?: 'header' | 'auth'
  className?: string
}) {
  const content = (
    <>
      <span className="brand-mark">C</span>
      <span>CV<span className="brand-accent">ai</span></span>
    </>
  )

  return (
    <>
      {variant === 'auth'
        ? <div className={`auth-brand ${className}`}>{content}</div>
        : <Link className={`brand ${className}`} href="/chat" aria-label="CVai chat">{content}</Link>}
      <style jsx>{`
        :global(.brand) {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 18px;
          font-weight: 720;
          letter-spacing: -.8px;
        }

        :global(.auth-brand) {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 19px;
          font-weight: 720;
          letter-spacing: -.8px;
        }

        :global(.brand-mark) {
          width: 34px;
          height: 34px;
          display: inline-grid;
          place-items: center;
          border-radius: 11px 11px 11px 4px;
          background: var(--green);
          color: white;
          font-family: Georgia, serif;
          font-size: 21px;
          font-weight: 500;
          letter-spacing: -1px;
        }

        :global(.brand .brand-mark) {
          width: 31px;
          height: 31px;
          border-radius: 10px 10px 10px 4px;
          font-size: 19px;
        }

        :global(.brand-accent) {
          color: var(--green);
        }
      `}</style>
    </>
  )
}
