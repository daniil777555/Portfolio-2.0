export default function WorkspaceFooter({ message }: { message: string }) {
  return (
    <footer className="workspace-footer">
      <span>CVAI STUDIO</span>
      <span>{message}</span>
      <style jsx>{`
        .workspace-footer {
          display: flex;
          justify-content: space-between;
          margin-top: 17px;
          color: #99a199;
          font-size: 12px;
        }

        .workspace-footer span:first-child {
          font-weight: 750;
          letter-spacing: 1px;
        }

        @media (max-width: 650px) {
          .workspace-footer {
            flex-direction: column;
            gap: 6px;
          }
        }
      `}</style>
    </footer>
  )
}
