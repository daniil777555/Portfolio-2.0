# CVai

CVai is a local-first AI assistant for writing and editing CVs. Sign in with
Google, add reference materials and instructions, and use the chat to create
and refine resume drafts with Gemini. TypeSafe Jev checks that requests are
relevant to CVs and job applications.

## Getting started

You need Node.js 20.9 or later, Python, and Docker with Compose. The application
and MarkItDown run locally; Docker runs PostgreSQL.

1. In `cvai/`, copy `.env.example` to `.env.local`.
2. Set unique values for `POSTGRES_PASSWORD`, `JWT_SECRET`, and
   `APP_ENCRYPTION_KEY`. Generate application secrets with
   `openssl rand -base64 32`; the encryption key must decode to exactly 32 bytes.
   Set `DATABASE_URL` to use the same PostgreSQL password.
3. Configure a Google OAuth web client and enable the Google Docs API in Google
   Cloud Console. Add these authorized redirect URIs:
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
- Download an assistant reply as Markdown, or connect Google Docs in **Settings**
  and export the reply to a new document.
- If a request fails, check the restored conversation before resending: the
  message may already have been saved.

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
