import { allDayEnd } from "./dates";
import { AppError, requireAdmin, type Actor, type Deps } from "./deps";
import { getAccessToken } from "./connection";
import { GoogleError, type AllDayEventInput, type CalendarEvent } from "./google/types";
import { log } from "./log";

const LEASE_MS = 2 * 60_000;
const MAX_AUTO_ATTEMPTS = 6;

export type SyncErrorCode = "auth_revoked" | "calendar_not_found" | "calendar_forbidden" | "rate_limited" | "network" | "rejected";
export type SyncOutcome = "synced" | "failed" | "busy" | "noop";

/** Deterministic Google event id (base32hex: a-v, 0-9) — the idempotency key for event creation. */
export function eventIdFor(requestId: string): string {
  return `bk${requestId.replaceAll("-", "").toLowerCase()}`;
}

interface SyncRow {
  request_id: string;
  calendar_id: string;
  event_id: string;
  status: "pending" | "synced" | "failed";
  attempts: number;
}

function buildEvent(row: SyncRow, req: { name: string; requested_date: string }): AllDayEventInput {
  return {
    id: row.event_id,
    summary: `בקש״צ — ${req.name}`,
    // Deliberately neutral: the reason is private and the calendar may be shared.
    description: `בקשה מס׳ ${row.request_id.slice(0, 8)} במערכת ניהול בקשות בקש״צ`,
    date: req.requested_date,
    endDateExclusive: allDayEnd(req.requested_date),
    requestId: row.request_id,
  };
}

function toCode(e: unknown): SyncErrorCode {
  if (e instanceof GoogleError) {
    switch (e.kind) {
      case "auth":
        return "auth_revoked";
      case "not_found":
        return "calendar_not_found";
      case "forbidden":
        return "calendar_forbidden";
      case "rate_limited":
        return "rate_limited";
      case "transient":
        return "network";
      default:
        return "rejected";
    }
  }
  return "rejected";
}

const AUTO_RETRY: ReadonlySet<SyncErrorCode> = new Set(["network", "rate_limited"]);

async function ensureEvent(deps: Deps, token: string, row: SyncRow, ev: AllDayEventInput): Promise<void> {
  const reconcile = async (existing: CalendarEvent) => {
    if (existing.status === "cancelled" || existing.start !== ev.date) {
      await deps.google.restoreEvent(token, row.calendar_id, ev);
    }
  };
  // After any earlier attempt the outcome at Google may be unknown (timeout, crash): look before creating.
  if (row.attempts > 1) {
    const existing = await deps.google.getEvent(token, row.calendar_id, ev.id);
    if (existing) return reconcile(existing);
  }
  const r = await deps.google.insertEvent(token, row.calendar_id, ev);
  if (r === "created") return;
  const existing = await deps.google.getEvent(token, row.calendar_id, ev.id);
  if (!existing) throw new GoogleError("invalid", "event id conflict");
  return reconcile(existing);
}

/**
 * Attempt one sync. Safe to call concurrently and repeatedly: a lease serialises attempts, and the
 * deterministic event id + reconcile-before-retry guarantees at most one event per request.
 */
export async function processSync(deps: Deps, requestId: string): Promise<SyncOutcome> {
  const now = deps.now();
  const nowIso = now.toISOString();
  const claimed = deps.db
    .prepare(
      `UPDATE calendar_sync SET lease_until = ?, attempts = attempts + 1, updated_at = ?
       WHERE request_id = ? AND status <> 'synced' AND (lease_until IS NULL OR lease_until < ?)`,
    )
    .run(new Date(now.getTime() + LEASE_MS).toISOString(), nowIso, requestId, nowIso);
  if (claimed.changes === 0) {
    const exists = deps.db.prepare("SELECT status FROM calendar_sync WHERE request_id = ?").get(requestId) as { status: string } | undefined;
    if (!exists || exists.status === "synced") return "noop";
    return "busy";
  }

  const row = deps.db.prepare("SELECT request_id, calendar_id, event_id, status, attempts FROM calendar_sync WHERE request_id = ?").get(requestId) as SyncRow;
  const req = deps.db
    .prepare("SELECT name, requested_date, status FROM requests WHERE id = ?")
    .get(requestId) as { name: string; requested_date: string; status: string };
  if (!req || req.status !== "accepted") {
    // Invariant violation (should be impossible): fail this row for good instead of throwing with the lease held.
    deps.db
      .prepare("UPDATE calendar_sync SET status='failed', lease_until=NULL, next_attempt_at=NULL, last_error_code='rejected', last_error_message='request not accepted', updated_at=? WHERE request_id=?")
      .run(nowIso, requestId);
    log("sync.invariant", { request: requestId });
    return "failed";
  }
  const ev = buildEvent(row, req);

  try {
    let token = await getAccessToken(deps);
    try {
      await ensureEvent(deps, token, row, ev);
    } catch (e) {
      // A rejected cached token: refresh once and retry the same idempotent operation.
      if (e instanceof GoogleError && e.kind === "auth") {
        token = await getAccessToken(deps, { forceRefresh: true });
        await ensureEvent(deps, token, row, ev);
      } else throw e;
    }
    deps.db
      .prepare(
        `UPDATE calendar_sync SET status='synced', synced_at=?, lease_until=NULL, next_attempt_at=NULL,
         last_error_code=NULL, last_error_message=NULL, updated_at=? WHERE request_id=?`,
      )
      .run(nowIso, nowIso, requestId);
    log("sync.synced", { request: requestId });
    return "synced";
  } catch (e) {
    const code = toCode(e);
    const retryAt =
      AUTO_RETRY.has(code) && row.attempts < MAX_AUTO_ATTEMPTS
        ? new Date(now.getTime() + Math.min(30_000 * 2 ** (row.attempts - 1), 3_600_000)).toISOString()
        : null;
    deps.db
      .prepare(
        `UPDATE calendar_sync SET status='failed', lease_until=NULL, next_attempt_at=?, last_error_code=?,
         last_error_message=?, updated_at=? WHERE request_id=?`,
      )
      .run(retryAt, code, e instanceof GoogleError ? e.message : "unexpected error", nowIso, requestId);
    log("sync.failed", { request: requestId, code, attempts: row.attempts });
    return "failed";
  }
}

/** Admin-triggered retry. Only failed syncs can be retried; the attempt itself is idempotent. */
export async function retrySync(deps: Deps, actor: Actor, requestId: string): Promise<SyncOutcome> {
  requireAdmin(actor);
  const row = deps.db.prepare("SELECT status FROM calendar_sync WHERE request_id = ?").get(requestId) as { status: string } | undefined;
  if (!row) throw new AppError("not_found");
  if (row.status === "synced") return "noop";
  if (row.status !== "failed") throw new AppError("not_failed");
  return processSync(deps, requestId);
}

/** Background pass: picks up pending rows (crash before first attempt) and failed rows whose backoff elapsed. */
export async function runDueSyncs(deps: Deps, limit = 10): Promise<number> {
  const nowIso = deps.now().toISOString();
  const grace = new Date(deps.now().getTime() - 10_000).toISOString();
  const conn = deps.db.prepare("SELECT status FROM google_connection WHERE id = 1").get() as { status: string } | undefined;
  if (conn?.status !== "connected") return 0;
  const due = deps.db
    .prepare(
      `SELECT request_id FROM calendar_sync
       WHERE (lease_until IS NULL OR lease_until < @now)
         AND ((status = 'pending' AND created_at < @grace)
              OR (status = 'failed' AND next_attempt_at IS NOT NULL AND next_attempt_at <= @now))
       ORDER BY created_at LIMIT @limit`,
    )
    .all({ now: nowIso, grace, limit }) as { request_id: string }[];
  let n = 0;
  for (const d of due) {
    try {
      await processSync(deps, d.request_id);
    } catch {
      log("sync.unexpected", { request: d.request_id }); // one bad row must not starve the others
    }
    n++;
  }
  return n;
}
