# CVai project overview

- CVai is a local-first CV editing assistant built with Next.js, TypeScript, PostgreSQL, Google OAuth, Gemini, and Microsoft MarkItDown (`README.md`).
- App Router routes are under `app/`; API handlers are under `app/api/`. Workspace pages share the auth-gated header and session provider from `app/(workspace)/layout.tsx`.
- Account deletion is handled by `app/api/account/route.ts` and `lib/delete-account.ts`; `README.md` summarizes its cleanup limits.
- Shared UI components are in `components/`; chat and settings features have dedicated subfolders. Global design tokens and resets live in `app/globals.css`; component and page styles are colocated in TSX using `styled-jsx` (`README.md`).
- `components/Dialog.tsx` provides an animated native modal with backdrop and Escape dismissal, reduced-motion support, focus restoration, and an option to disable closing during pending actions.
- Follow `AGENTS.md` before Next.js changes and consult the installed version-specific guides under `node_modules/next/dist/docs/`.
- Follow `eslint.config.mjs` when writing or editing code, including its stylistic rules and TSX-specific overrides; validate changed files with ESLint.
- Package scripts in `package.json`: `npm test`, `npm run lint`, and `npm run build`. On macOS/Linux, `npm run start:local` installs dependencies, starts PostgreSQL via Docker, and launches the app with the Python virtual environment active.