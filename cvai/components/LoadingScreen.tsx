export default function LoadingScreen() {
  return (
    <main className="loading-screen">
      <span className="spinner" />
      Loading your workspace
      <style jsx>{`
        .loading-screen {
          min-height: 100vh;
          display: grid;
          place-content: center;
          justify-items: center;
          gap: 14px;
          color: var(--muted);
          font-size: 13px;
        }

        .spinner {
          width: 30px;
          height: 30px;
          border: 2px solid #dce5dc;
          border-top-color: var(--green);
          border-radius: 50%;
          animation: spin .8s linear infinite;
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </main>
  )
}
