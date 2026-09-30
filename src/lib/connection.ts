import { createHash } from "node:crypto";
import { decryptSecret, encryptSecret, randomToken, sha256 } from "./crypto";
import { AppError, requireAdmin, type Actor, type Deps } from "./deps";
import { GoogleError, type CalendarInfo } from "./google/types";
import { log } from "./log";

const AAD_REFRESH = "google:refresh";
const AAD_ACCESS = "google:access";
const AAD_VERIFIER = "google:verifier";
const STATE_TTL_MS = 10 * 60_000;

export interface ConnectionRow {
  id: 1;
  user_id: string;
  account_email: string | null;
  status: "connected" | "needs_reconnect";
  refresh_token_enc: string | null;
  access_token_enc: string | null;
  access_expires_at: string | null;
  calendar_id: string | null;
  calendar_summary: string | null;
  connected_at: string;
  updated_at: string;
}

export function getConnection(deps: Deps): ConnectionRow | undefined {
  return deps.db.prepare("SELECT * FROM google_connection WHERE id = 1").get() as ConnectionRow | undefined;
}

/** Safe for rendering: no secrets. */
export interface ConnectionStatus {
  state: "disconnected" | "needs_reconnect" | "no_calendar" | "ready";
  accountEmail: string | null;
  calendarId: string | null;
  calendarSummary: string | null;
}

export function connectionStatus(deps: Deps): ConnectionStatus {
  const c = getConnection(deps);
  if (!c) return { state: "disconnected", accountEmail: null, calendarId: null, calendarSummary: null };
  const base = { accountEmail: c.account_email, calendarId: c.calendar_id, calendarSummary: c.calendar_summary };
  if (c.status === "needs_reconnect") return { state: "needs_reconnect", ...base };
  return { state: c.calendar_id ? "ready" : "no_calendar", ...base };
}

export function isCalendarReady(deps: Deps): boolean {
  return connectionStatus(deps).state === "ready";
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Begin OAuth. `state` is random, single-use, stored hashed and bound to this admin. */
export function startConnect(deps: Deps, actor: Actor): { url: string; state: string } {
  requireAdmin(actor);
  const state = randomToken(32);
  const verifier = randomToken(48);
  const now = deps.now();
  deps.db.prepare("DELETE FROM oauth_states WHERE expires_at < ?").run(now.toISOString());
  deps.db
    .prepare("INSERT INTO oauth_states (state_hash, user_id, verifier_enc, expires_at) VALUES (?, ?, ?, ?)")
    .run(sha256(state), actor.id, encryptSecret(verifier, AAD_VERIFIER), new Date(now.getTime() + STATE_TTL_MS).toISOString());
  return { url: deps.google.buildAuthUrl({ state, codeChallenge: pkceChallenge(verifier) }), state };
}

/** Finish OAuth. The caller must pass the *currently authenticated* admin; state must belong to them. */
export async function completeConnect(deps: Deps, actor: Actor, params: { state: string; code: string }): Promise<void> {
  requireAdmin(actor);
  const nowIso = deps.now().toISOString();
  // Single use: deleting is the claim.
  const row = deps.db
    .prepare("DELETE FROM oauth_states WHERE state_hash = ? AND user_id = ? AND expires_at >= ? RETURNING verifier_enc")
    .get(sha256(params.state), actor.id, nowIso) as { verifier_enc: string } | undefined;
  if (!row) throw new AppError("invalid", "invalid oauth state");

  const verifier = decryptSecret(row.verifier_enc, AAD_VERIFIER);
  const tokens = await deps.google.exchangeCode(params.code, verifier);
  if (!tokens.refreshToken) throw new AppError("invalid", "no refresh token returned");

  const calendars = await deps.google.listWritableCalendars(tokens.accessToken);
  const accountEmail = calendars.find((c) => c.primary)?.id ?? null;
  const prev = getConnection(deps);
  // Keep the chosen calendar only when it is the same Google account and the calendar is still writable.
  const keep = prev && prev.account_email === accountEmail ? calendars.find((c) => c.id === prev.calendar_id) : undefined;

  deps.db.transaction(() => {
    deps.db
      .prepare(
        `INSERT INTO google_connection (id, user_id, account_email, status, refresh_token_enc, access_token_enc, access_expires_at, scope, calendar_id, calendar_summary, connected_at, updated_at)
         VALUES (1, @user, @email, 'connected', @rt, @at, @exp, @scope, @cal, @calName, @now, @now)
         ON CONFLICT(id) DO UPDATE SET user_id=@user, account_email=@email, status='connected', refresh_token_enc=@rt,
           access_token_enc=@at, access_expires_at=@exp, scope=@scope, calendar_id=@cal, calendar_summary=@calName, connected_at=@now, updated_at=@now`,
      )
      .run({
        user: actor.id,
        email: accountEmail,
        rt: encryptSecret(tokens.refreshToken!, AAD_REFRESH),
        at: encryptSecret(tokens.accessToken, AAD_ACCESS),
        exp: new Date(deps.now().getTime() + tokens.expiresInSec * 1000).toISOString(),
        scope: tokens.scope,
        cal: keep?.id ?? null,
        calName: keep?.summary ?? null,
        now: nowIso,
      });
    // Syncs that failed only because access was revoked become due again.
    deps.db
      .prepare("UPDATE calendar_sync SET next_attempt_at = ? WHERE status = 'failed' AND last_error_code IN ('auth_revoked', 'calendar_not_found', 'calendar_forbidden')")
      .run(nowIso);
  })();
  log("google.connected");
}

export async function disconnect(deps: Deps, actor: Actor): Promise<void> {
  requireAdmin(actor);
  const c = getConnection(deps);
  if (!c) return;
  deps.db.prepare("DELETE FROM google_connection WHERE id = 1").run();
  // Pending syncs stay queued (failed/auth) and resume on reconnect; decisions are untouched.
  deps.db
    .prepare(
      "UPDATE calendar_sync SET status='failed', last_error_code='auth_revoked', last_error_message='google disconnected', next_attempt_at=NULL, lease_until=NULL WHERE status='pending'",
    )
    .run();
  try {
    if (c.refresh_token_enc) await deps.google.revoke(decryptSecret(c.refresh_token_enc, AAD_REFRESH));
  } catch {
    /* best effort; local credentials are already gone */
  }
  log("google.disconnected");
}

const inflight = new Map<string, Promise<string>>();

/** Returns a valid access token, refreshing if needed. Marks the connection for reconnect when access was revoked. */
export async function getAccessToken(deps: Deps, opts: { forceRefresh?: boolean } = {}): Promise<string> {
  const c = getConnection(deps);
  if (!c || c.status !== "connected" || !c.refresh_token_enc) throw new GoogleError("auth", "not connected");
  const fresh =
    !opts.forceRefresh && c.access_token_enc && c.access_expires_at && new Date(c.access_expires_at).getTime() - deps.now().getTime() > 60_000;
  if (fresh) return decryptSecret(c.access_token_enc!, AAD_ACCESS);

  const existing = inflight.get(c.refresh_token_enc);
  if (existing) return existing;
  const p = (async () => {
    try {
      const t = await deps.google.refreshAccessToken(decryptSecret(c.refresh_token_enc!, AAD_REFRESH));
      deps.db
        .prepare("UPDATE google_connection SET access_token_enc=?, access_expires_at=?, updated_at=? WHERE id=1")
        .run(
          encryptSecret(t.accessToken, AAD_ACCESS),
          new Date(deps.now().getTime() + t.expiresInSec * 1000).toISOString(),
          deps.now().toISOString(),
        );
      return t.accessToken;
    } catch (e) {
      if (e instanceof GoogleError && e.kind === "auth") markNeedsReconnect(deps);
      throw e;
    }
  })();
  // Registered before it can settle, and cleared only after settling (even if it rejects synchronously).
  inflight.set(c.refresh_token_enc, p);
  const clear = () => inflight.delete(c.refresh_token_enc!);
  p.then(clear, clear);
  return p;
}

export function markNeedsReconnect(deps: Deps): void {
  deps.db
    .prepare(
      "UPDATE google_connection SET status='needs_reconnect', access_token_enc=NULL, access_expires_at=NULL, refresh_token_enc=NULL, updated_at=? WHERE id=1",
    )
    .run(deps.now().toISOString());
  log("google.needs_reconnect");
}

export async function listCalendars(deps: Deps, actor: Actor): Promise<CalendarInfo[]> {
  requireAdmin(actor);
  const token = await getAccessToken(deps);
  return deps.google.listWritableCalendars(token);
}

/** The calendar id comes from the client, but is only accepted if Google lists it as writable for the admin. */
export async function selectCalendar(deps: Deps, actor: Actor, calendarId: string): Promise<void> {
  requireAdmin(actor);
  const list = await listCalendars(deps, actor);
  const cal = list.find((c) => c.id === calendarId);
  if (!cal) throw new AppError("invalid", "calendar not writable");
  deps.db
    .prepare("UPDATE google_connection SET calendar_id=?, calendar_summary=?, updated_at=? WHERE id=1")
    .run(cal.id, cal.summary, deps.now().toISOString());
}
