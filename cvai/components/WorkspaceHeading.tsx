import Eyebrow from '@/components/Eyebrow'

export default function WorkspaceHeading({
  eyebrow,
  title,
  accent,
  description,
  action
}: {
  eyebrow: string
  title: string
  accent?: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <div className="workspace-heading">
      <div>
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1>{title}{accent && <> <em>{accent}</em></>}</h1>
        <p>{description}</p>
      </div>
      {action}
      <style jsx>{`
        .workspace-heading {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 24px;
          margin: 0 0 26px;
        }

        h1 {
          margin: 11px 0 7px;
          color: var(--ink);
          font-family: Georgia, "Times New Roman", serif;
          font-size: clamp(34px, 5vw, 46px);
          font-weight: 400;
          letter-spacing: -1.7px;
        }

        h1 em {
          color: var(--green);
          font-weight: 400;
        }

        p {
          margin: 0;
          color: #78827b;
          font-size: 12px;
        }

        @media (max-width: 650px) {
          .workspace-heading {
            align-items: flex-start;
            flex-direction: column;
            gap: 15px;
          }

          h1 {
            font-size: 38px;
          }
        }
      `}</style>
    </div>
  )
}
