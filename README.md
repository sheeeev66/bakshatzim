# בקש״צ — ניהול בקשות עם סנכרון ליומן Google

Hebrew/RTL web app. Requesters submit a request (name, date, reason). One administrator reviews requests and
accepts or declines them; accepted requests become all-day events in a Google Calendar the administrator chose.

**Stack:** Next.js 16 (App Router, server actions) · TypeScript · SQLite (`better-sqlite3`) with SQL migrations ·
Google OAuth + Calendar REST API via `fetch` · Vitest · Playwright.

## How it works

- **Auth:** email + password (scrypt), DB-backed sessions (HttpOnly cookie, token stored hashed). Registration only ever
  creates *requesters*. The single administrator is created from the server shell (`npm run admin:create`); a DB unique
  index guarantees at most one admin.
- **Google:** only the administrator connects Google (OAuth 2.0, PKCE, single-use `state` bound to the admin's user id).
  Scopes: `calendar.calendarlist.readonly` (list writable calendars) and `calendar.events` (create events).
  Tokens are encrypted (AES-256-GCM) with `TOKEN_ENCRYPTION_KEY` and never leave the server.
- **Approval:** one transaction does `UPDATE requests … WHERE status='pending'` *and* inserts a `calendar_sync` row that
  captures the destination calendar. Only one caller can win; a second click/tab/process gets "already processed".
- **Sync:** the event id is deterministic (`bk` + request id, valid base32hex), so Google rejects duplicates with 409.
  Every retry after an uncertain attempt first looks the event up (`events.get`) before inserting. Covered cases:
  repeated clicks, concurrent approvals, retries, crash after creation, timeout after creation, event deleted in Calendar.
  Attempts are serialised by a lease. An in-process loop (`src/instrumentation.ts`, every 30 s) retries interrupted and
  failed syncs with backoff; the admin can also retry manually. Revoked access (`invalid_grant`) marks the connection
  "needs reconnect", blocks new approvals (declines still work), and failed syncs resume automatically after reconnecting.
- **Privacy:** the calendar event contains the name and a neutral reference only — never the reason.
- **Dates:** requested dates are `YYYY-MM-DD` strings, never instants; "today" is computed in `Asia/Jerusalem`.

## Local setup

```bash
npm install
cp .env.example .env.local      # fill in values (see below)
npm run db:migrate              # also runs automatically on first start
npm run admin:create -- you@example.com     # prompts for a password (hidden)
npm run dev                     # http://localhost:3000
```

Generate the encryption key: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

**Without Google credentials** you can still run everything using the labelled development mock: set `GOOGLE_MOCK=1`.
The settings screen shows a "מצב הדגמה" banner, and the server **refuses to run the mock when `NODE_ENV=production`**.
The mock never touches Google.

### Scripts

| Script | Purpose |
|---|---|
| `npm run check` | typecheck + unit tests + production build |
| `npm test` / `npm run test:tz` | unit tests (mocked Google) / same under extreme system time zones |
| `npm run test:e2e` | Playwright, desktop + mobile, Hebrew RTL, uses the mock (dev server, port 3100) |
| `npm run db:migrate` | apply SQL files in `migrations/` |
| `npm run admin:create -- <email>` | create the single administrator |

## Google Cloud OAuth setup

1. Google Cloud Console → create/select a project → **APIs & Services → Library** → enable **Google Calendar API**.
2. **OAuth consent screen** (Google Auth Platform): choose *External* (or *Internal* in a Workspace org), app name, support email.
   Add the scopes:
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
   - `https://www.googleapis.com/auth/calendar.events`

   While the app is in *Testing*, add the administrator's Google account as a **test user** (refresh tokens of apps left in
   Testing expire after 7 days — publish the app to *In production* for a permanent connection; these are sensitive
   scopes, so Google may require verification for external users beyond the test/owner accounts).
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   **Authorized redirect URIs** (exact match, `APP_URL` + `/api/google/callback`):
   - local: `http://localhost:3000/api/google/callback`
   - production: `https://YOUR_DOMAIN/api/google/callback`
4. Put the client id/secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`; set `APP_URL` to the same origin you registered.
5. Sign in as the admin → **הגדרות יומן** → connect → choose the destination calendar (only writable calendars are offered).

## Assigning the initial administrator (securely)

The admin role cannot be obtained through the website. On the server (shell access required):

```bash
npm run admin:create -- admin@example.com        # interactive hidden password prompt
# or non-interactive: ADMIN_PASSWORD='…' npm run admin:create -- admin@example.com
```

It refuses to run if an administrator already exists. Use an email nobody else can register first (run this *before*
opening the site to the public). Losing the admin account requires direct database access to recover.

## Deployment

The app needs a **long-running Node process and a persistent disk** (SQLite + in-process retry loop). It is **not suitable
for serverless hosts** (Vercel etc.) as is. Good fits: a VPS, Fly.io/Railway/Render with a volume, or Docker.

Required production environment: `APP_URL` (https), `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`DATABASE_PATH` (on the persistent volume), `NODE_ENV=production`. The server refuses to start in production if any is missing,
if `APP_URL` is not https, or if `GOOGLE_MOCK` is set.

```bash
docker build -t bakshatzim .
docker run -d --name bakshatzim -p 3000:3000 -v bakshatzim-data:/data \
  -e APP_URL=https://your.domain -e DATABASE_PATH=/data/bakshatzim.db \
  -e TOKEN_ENCRYPTION_KEY=… -e GOOGLE_CLIENT_ID=… -e GOOGLE_CLIENT_SECRET=… bakshatzim
docker exec -it bakshatzim npm run admin:create -- admin@example.com
```

Or without Docker: `npm ci && npm run build && npm run db:migrate && npm start` behind an HTTPS reverse proxy.

Notes:
- Run **one instance** (rate limiting is in memory; SQLite is single-writer). Back up the DB file and keep the same
  `TOKEN_ENCRYPTION_KEY` (changing it means reconnecting Google).
- Behind a proxy forward `Host`/`X-Forwarded-Host` and `X-Forwarded-For`; Next's server-action Origin check compares
  Origin to Host. If they differ, add the public host to `experimental.serverActions.allowedOrigins` in `next.config.ts`.
- Set `TRUST_PROXY=1` only when a reverse proxy you control appends to `X-Forwarded-For`; it enables per-IP rate limits
  (per-account login limits always apply). Mounted volumes must be writable by uid 1000 (`node`).
- If you reconnect Google as a *different* account, already-accepted requests stay bound to the calendar chosen at approval
  time; they will fail (visibly, retryable) unless the new account can write to that calendar.
- Sign-up has no email verification (no email is sent, by design). Anyone can register as a requester.

## Verification status

Automated tests use **mocked** Google responses only. A real Google Calendar round-trip has **not** been tested (it needs
your OAuth credentials) — treat it as a required manual acceptance step: follow the OAuth setup above and do the manual
checklist: connect, pick a calendar, accept a request, see the all-day event on the right date; revoke access at
https://myaccount.google.com/permissions and confirm the app shows the reconnect flow.
