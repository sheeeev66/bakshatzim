# בקש״צ

Anyone can submit a request (name, date, reason). One owner signs in with Google, accepts or declines, and an accepted request becomes an all-day event in their Google Calendar.

- **Public form** at `/`: no account needed.
- **Owner page** at `/admin`: Pending / Accepted / Declined tabs, search by name, undo a decision, bulk delete.
- **Accept** creates the calendar event. If that fails, the request is still accepted and shows an **Add event** button.
- **Warnings** (never blocking): another request already accepted for that date, or existing events in the calendar that day.

Nothing runs in the background: no cron, no workers. Everything happens when someone clicks.

## Run it locally

You need a Supabase project and a Google Cloud OAuth client.

**1. Database.** In Supabase, open *SQL Editor* and run [`supabase/schema.sql`](supabase/schema.sql).

**2. Google.** In Google Cloud Console:
1. *APIs & Services → Library*: enable **Google Calendar API**.
2. *OAuth consent screen*: add the owner's Google account under **Test users** (the calendar scope is sensitive; in "Testing" mode only listed users can sign in).
3. *Credentials → Create credentials → OAuth client ID → Web application*. Add these **Authorized redirect URIs**:
   - `http://localhost:3000/api/auth/callback`
   - `https://<your-vercel-domain>/api/auth/callback`

**3. Environment.** Copy `.env.example` to `.env.local` and fill in the five values:

| Variable | Where it comes from |
|---|---|
| `SUPABASE_URL` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | same page (`service_role`, server-only: never expose it) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the OAuth client above |
| `OWNER_EMAIL` | the one Google account allowed to manage requests |

There is no app URL setting: the redirect address is taken from the address you open the app on.

**4. Start.**

```bash
npm install
npm run dev     # http://localhost:3000
```

## Deploy to Vercel

To run your own copy, you need free accounts on GitHub, Vercel, Supabase and Google Cloud.

**1. Fork and import.** Fork this repo on GitHub. In Vercel, click *Add New → Project*, pick your fork, and keep the detected Next.js settings. Don't deploy yet (or let the first deploy fail; it needs the variables below).

**2. Create the database.** In Supabase, create a project, then open *SQL Editor* and run [`supabase/schema.sql`](supabase/schema.sql). Copy the project URL and the `service_role` key from *Project Settings → API*.

**3. Set the environment variables.** In Vercel, open *Project → Settings → Environment Variables* and add all five for the Production environment:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | the `service_role` key (keep it secret) |
| `GOOGLE_CLIENT_ID` | from step 4 |
| `GOOGLE_CLIENT_SECRET` | from step 4 |
| `OWNER_EMAIL` | the Google account that will manage requests |

If you don't have the Google values yet, deploy first to get your domain, then come back to add them.

**4. Set up Google.** In Google Cloud Console, follow the *Google* step from [Run it locally](#run-it-locally), and add this **Authorized redirect URI** using your Vercel production domain:

```
https://<your-domain>.vercel.app/api/auth/callback
```

Also add `OWNER_EMAIL` under *OAuth consent screen → Test users*.

**5. Deploy.** Click *Deploy* in Vercel (or *Redeploy* if it already ran). Environment variable changes only apply to new deployments, so always redeploy after editing them.

**6. Check it.** Open your domain, submit a request, sign in at `/admin`, accept it, and confirm the event shows up in your calendar.

Troubleshooting:
- **"Access blocked: ... has not completed the Google verification process"**: the account signing in isn't listed under *Test users* in the OAuth consent screen. Add it there. Changing `OWNER_EMAIL` alone is not enough; Google checks its own list first.
- **`redirect_uri_mismatch`**: the redirect URI in Google must match the domain you opened the app on exactly, including `https://` and no trailing slash.
- **Preview deployments** have different domains. Sign in on the production domain, or add each preview URL to Google's redirect URIs.
- **Custom domain**: add its `/api/auth/callback` URL to Google as well.

## How it is built

- Next.js (App Router, server actions) + Supabase Postgres + plain `fetch` to Google. No auth library.
- Sign-in: Google OAuth. Only `OWNER_EMAIL` (verified) is accepted. The session is a random token in an httpOnly cookie; only its hash is stored in the `sessions` table, next to the Google refresh token used for calendar calls.
- The database is reached only with the service-role key; row-level security is on with no policies, so the public anon key can read nothing.
- Every owner action re-checks the session on the server. Decisions are applied only if the request is still in the expected state, so double clicks and stale pages are harmless.
- Calendar events use a deterministic id derived from the request, so retrying "Add event" can never create duplicates, and a previously deleted event is restored instead of silently skipped. The reason text is never sent to the calendar.
- Spam protection: hidden honeypot field, 5 requests per IP per hour, and a cap of 500 pending requests.

Things to know:
- The refresh token is stored unencrypted in your Supabase database. Treat the service-role key like a password.
- Per-IP limiting trusts `X-Forwarded-For`, which Vercel sets. Behind other proxies, make sure the header cannot be spoofed.
- Deleting requests does not delete calendar events that were already created.
- The list shows at most 1000 requests per tab.

## Tests

```bash
npm run typecheck
npm test            # unit tests; database-backed tests need TEST_DATABASE_URL
npm run test:e2e    # real browser tests (desktop + mobile); needs TEST_DATABASE_URL
```

The database-backed tests and browser tests need a **throwaway local Postgres** with `supabase/schema.sql` loaded (they truncate the tables; they refuse to run against supabase.co):

```bash
createdb bakshatzim_test && psql bakshatzim_test -f supabase/schema.sql
export TEST_DATABASE_URL=postgres://localhost/bakshatzim_test
npm test && npm run test:e2e
```

Tests use a small stand-in for Supabase's REST layer (`tests/support/rest-shim.mjs`) in front of that real Postgres, and a fake Google (`tests/support/fake-google.mjs`). They cannot prove the real Google consent screen or a real Supabase project work; do the manual check below once.

**Manual check after setup:** submit a request on `/`, sign in at `/admin`, accept it, and confirm the event appears in your calendar.
