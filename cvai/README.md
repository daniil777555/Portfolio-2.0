# CVai

CVai is a local-first AI assistant for writing and editing CVs. Sign in with
Google, add reference materials and instructions, and use the chat to create
and refine resume drafts with Gemini. TypeSafe Jev checks that requests are
relevant to CVs and job applications.

## Getting started

You need Node.js 20.19+ (20.x), 22.13+ (22.x), or 24.11+, Python, and Docker
with Compose. The application and MarkItDown run locally; Docker runs PostgreSQL.

1. In `cvai/`, copy `.env.example` to `.env.local`.
2. Set unique values for `POSTGRES_PASSWORD`, `JWT_SECRET`, and
   `APP_ENCRYPTION_KEY`. Generate application secrets with
   `openssl rand -base64 32`; the encryption key must decode to exactly 32 bytes.
   Set `DATABASE_URL` to use the same PostgreSQL password.
3. Configure a Google OAuth web client and enable the Google Docs API in Google
   Cloud Console in the same project as the OAuth client. Add these authorized redirect URIs:
   - `http://localhost:3000/api/auth/google/callback`
   - `http://localhost:3000/api/docs/google/callback`
4. Add the OAuth client ID and secret, Gemini API key, and TypeSafe API key to
   `.env.local`. The Gemini key is configured on the server and shared by users
   of that instance. Keep all credentials out of Git and chat.
5. On macOS or Linux, install the dependencies and start the application:

   ```sh
   npm run start:local
   ```

The command creates the Python environment, installs Python and npm
dependencies, starts PostgreSQL, and runs the app with MarkItDown available.
It checks or installs dependencies on each run and may download packages.
Open [http://localhost:3000](http://localhost:3000). The database schema is
initialized automatically when the PostgreSQL volume is first created.

For a faster subsequent start, if PostgreSQL is already running:

```sh
. .venv/bin/activate
npm run dev
```

## Using CVai

- In **Settings**, add reference files or writing instructions, edit text and
  Markdown files, and delete materials you no longer need. Other uploaded formats
  can be previewed where supported or downloaded.
- Create conversations in **Chat** and ask for CV-related help. Each conversation
  has its own history; assistant replies remain in the chat rather than becoming
  reference files.
- Download an assistant reply as Markdown or PDF, or connect Google Docs in
  **Settings** and export it to a new document. If a reply contains multiple documents, choose
  which one to export. CV sections receive CV-specific formatting; other
  documents use their own text and heading styles. Google Docs opens in a new
  tab after export; allow pop-ups if your browser blocks it. Older replies
  remain readable and can still be exported. Edit `lib/google-docs-config.ts`
  to adjust page margins, fonts, colors, spacing, heading sizes, section lines,
  and list styles. Page margins use centimeters; other sizes and distances use
  points. Line spacing uses percentages, and RGB color components range from 0 to 1.
  PDF is generated on the application server without Google Docs, with
  selectable text and embedded Noto Sans fonts for Latin, Cyrillic, and Greek.
  It uses the same margins, colors, sizes, and spacing where supported, but
  cannot reproduce every Google Docs style exactly; unsupported characters
  cause an export error.
- If a request fails, check the restored conversation before resending: the
  message may already have been saved.
- To inspect Gemini's original response, open your browser's Network tab before
  sending a message, select the `POST /api/chat` request, and inspect its
  `rawReply` field. It can contain private information; avoid sharing it.
- If Google Docs export fails, check the displayed error and server logs. A 403
  can mean the API is disabled, access is insufficient, or a quota or project
  policy blocks the request. If adding content fails after creation, an empty
  document may remain in Google Drive.

Jev receives only the latest message for relevance checking, not the uploaded
materials or chat history. Unrelated requests and CVai's notice are saved but
excluded from future Gemini context. For accepted requests, Gemini receives the
latest 12 eligible messages and up to 20 reference files and instructions,
limited to 30,000 characters in total.

## Files and data

Uploaded `.txt` and `.md` files are stored as editable Markdown. PDF, DOCX,
PPTX, XLSX, CSV, HTML, JSON, and XML files retain their original and are
converted to Markdown with MarkItDown for use in chat. The upload limit is
15 MB per file.

PostgreSQL stores user data and conversation history in a Docker volume.
Uploaded files are stored locally in the ignored `data/` directory, outside
the database. Back up both locations if needed. Deleting a CVai account does
not delete exported Google Docs or revoke Google consent.

Local filesystem storage is intended for a single-instance proof of concept.
For deployment, use persistent private storage, managed PostgreSQL, HTTPS,
and a production secret manager.

## Development

- Paginated API responses include a nullable `nextCursor`. Pass it as the
  `cursor` query parameter to load the next page: 30 conversations, 50 older
  messages (returned chronologically), or 10 materials. When paging
  `GET /api/chat`, also pass the `conversationId` returned by the first
  response so that subsequent pages stay in the same conversation.
- Simple database reads use TypeORM repositories; transactions, locking, and
  cursor-based queries use PostgreSQL directly. Per Node.js process, the
  PostgreSQL and TypeORM pools allow up to 10 and 5 connections respectively.
- Client components can call `useNotification()` from
  `components/NotificationContext.tsx` to enqueue an `info`, `success`, or
  `error` Toast. Notifications remain visible across page navigation and
  dismiss automatically after five seconds.
- `openInNewTab()` in `lib/open-in-new-tab.ts` opens an HTTP(S) URL and returns
  the window handle or `null` on failure. Callers must validate the destination
  and handle failures, including pop-up blocking after asynchronous operations.
