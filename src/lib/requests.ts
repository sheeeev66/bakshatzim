import { newId } from "./db";
import { todayInJerusalem, isValidDateString } from "./dates";
import { AppError, requireAdmin, type Actor, type Deps } from "./deps";
import { isCalendarReady, getConnection } from "./connection";
import { eventIdFor } from "./sync";
import { log } from "./log";
import { LIMITS, normalizeText, validateRequestInput, type FieldErrors } from "./validation";

export type RequestStatus = "pending" | "accepted" | "declined";
export type SyncStatus = "pending" | "synced" | "failed";

export interface RequestView {
  id: string;
  name: string;
  requested_date: string;
  reason: string;
  status: RequestStatus;
  created_at: string;
  reviewed_at: string | null;
  decline_reason: string | null;
  sync_status: SyncStatus | null; // null = not applicable
  requester_email?: string;
  reviewer_email?: string | null;
  sync_error_code?: string | null;
  sync_attempts?: number | null;
  sync_next_attempt_at?: string | null;
  calendar_summary?: string | null;
}

const SELECT = `
  SELECT r.id, r.name, r.requested_date, r.reason, r.status, r.created_at, r.reviewed_at, r.decline_reason,
         s.status AS sync_status, s.last_error_code AS sync_error_code, s.attempts AS sync_attempts,
         s.next_attempt_at AS sync_next_attempt_at, s.calendar_summary AS calendar_summary,
         u.email AS requester_email, rv.email AS reviewer_email
  FROM requests r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN users rv ON rv.id = r.reviewed_by
  LEFT JOIN calendar_sync s ON s.request_id = r.id`;

const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

export type SubmitResult =
  | { ok: true; id: string; duplicate: boolean }
  | { ok: false; errors: FieldErrors };

export function submitRequest(
  deps: Deps,
  actor: Actor,
  raw: { name?: unknown; date?: unknown; reason?: unknown },
  submissionKey: string,
): SubmitResult {
  if (actor.role !== "requester") throw new AppError("forbidden");
  if (!KEY_RE.test(submissionKey)) throw new AppError("invalid", "bad submission key");
  const v = validateRequestInput(raw, todayInJerusalem(deps.now()));
  if (!v.ok) return v;

  const id = newId();
  const res = deps.db
    .prepare(
      `INSERT INTO requests (id, user_id, submission_key, name, requested_date, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
       ON CONFLICT (user_id, submission_key) DO NOTHING`,
    )
    .run(id, actor.id, submissionKey, v.value.name, v.value.date, v.value.reason, deps.now().toISOString());
  if (res.changes === 1) {
    log("request.submitted", { request: id });
    return { ok: true, id, duplicate: false };
  }
  const existing = deps.db
    .prepare("SELECT id FROM requests WHERE user_id = ? AND submission_key = ?")
    .get(actor.id, submissionKey) as { id: string };
  return { ok: true, id: existing.id, duplicate: true };
}

export function listOwnRequests(deps: Deps, actor: Actor): RequestView[] {
  const rows = deps.db
    .prepare(`${SELECT} WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id LIMIT 200`)
    .all(actor.id) as RequestView[];
  return rows.map(publicView);
}

/** Ownership is enforced in the query. Non-owners get null (indistinguishable from "does not exist"). */
export function getOwnRequest(deps: Deps, actor: Actor, id: string): RequestView | null {
  const row = deps.db.prepare(`${SELECT} WHERE r.id = ? AND r.user_id = ?`).get(id, actor.id) as RequestView | undefined;
  return row ? publicView(row) : null;
}

// Requesters see decisions and calendar confirmation, not internals (errors, attempts, other users' emails).
function publicView(r: RequestView): RequestView {
  return {
    id: r.id,
    name: r.name,
    requested_date: r.requested_date,
    reason: r.reason,
    status: r.status,
    created_at: r.created_at,
    reviewed_at: r.reviewed_at,
    decline_reason: r.decline_reason,
    sync_status: r.sync_status,
  };
}

export interface AdminFilter {
  status?: RequestStatus | "all";
  from?: string;
  to?: string;
  q?: string;
  page?: number;
}
export const PAGE_SIZE = 25;

export function listAdminRequests(deps: Deps, actor: Actor, f: AdminFilter): { rows: RequestView[]; total: number; counts: Record<RequestStatus, number> } {
  requireAdmin(actor);
  const where: string[] = [];
  const p: Record<string, string | number> = {};
  if (f.status && f.status !== "all") {
    where.push("r.status = @status");
    p.status = f.status;
  }
  if (f.from && isValidDateString(f.from)) {
    where.push("r.requested_date >= @from");
    p.from = f.from;
  }
  if (f.to && isValidDateString(f.to)) {
    where.push("r.requested_date <= @to");
    p.to = f.to;
  }
  const q = normalizeText(f.q).slice(0, LIMITS.name);
  if (q) {
    where.push("r.name LIKE @q ESCAPE '\\'");
    p.q = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (deps.db.prepare(`SELECT COUNT(*) AS n FROM requests r ${w}`).get(p) as { n: number }).n;
  const page = Math.max(1, Math.floor(f.page ?? 1));
  const rows = deps.db
    .prepare(
      `${SELECT} ${w}
       ORDER BY (r.status = 'pending') DESC, (CASE WHEN r.status = 'pending' THEN r.requested_date END) ASC, r.created_at DESC, r.id
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...p, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }) as RequestView[];
  const counts = { pending: 0, accepted: 0, declined: 0 } as Record<RequestStatus, number>;
  for (const c of deps.db.prepare("SELECT status, COUNT(*) AS n FROM requests GROUP BY status").all() as { status: RequestStatus; n: number }[]) counts[c.status] = c.n;
  return { rows, total, counts };
}

export function getAdminRequest(deps: Deps, actor: Actor, id: string): RequestView | null {
  requireAdmin(actor);
  return (deps.db.prepare(`${SELECT} WHERE r.id = ?`).get(id) as RequestView | undefined) ?? null;
}

/**
 * Atomically Pending -> Accepted and enqueue the durable sync task in the same transaction.
 * The conditional UPDATE is the concurrency guard: only one caller can ever win.
 */
export function acceptRequest(deps: Deps, actor: Actor, id: string): { syncId: string } {
  requireAdmin(actor);
  const tx = deps.db.transaction(() => {
    const conn = getConnection(deps);
    if (!conn || conn.status !== "connected" || !conn.calendar_id || !isCalendarReady(deps)) {
      throw new AppError("calendar_not_ready");
    }
    const nowIso = deps.now().toISOString();
    const res = deps.db
      .prepare("UPDATE requests SET status='accepted', reviewed_by=?, reviewed_at=? WHERE id=? AND status='pending'")
      .run(actor.id, nowIso, id);
    if (res.changes === 0) {
      const exists = deps.db.prepare("SELECT 1 FROM requests WHERE id = ?").get(id);
      throw new AppError(exists ? "already_processed" : "not_found");
    }
    deps.db
      .prepare(
        `INSERT INTO calendar_sync (request_id, calendar_id, calendar_summary, event_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(id, conn.calendar_id, conn.calendar_summary, eventIdFor(id), nowIso, nowIso);
    return { syncId: id };
  });
  const out = tx.immediate();
  log("request.accepted", { request: id });
  return out;
}

export function declineRequest(deps: Deps, actor: Actor, id: string, explanation?: string): void {
  requireAdmin(actor);
  const note = normalizeText(explanation);
  if (note.length > LIMITS.declineReason) throw new AppError("invalid", "explanation too long");
  const res = deps.db
    .prepare(
      "UPDATE requests SET status='declined', reviewed_by=?, reviewed_at=?, decline_reason=? WHERE id=? AND status='pending'",
    )
    .run(actor.id, deps.now().toISOString(), note || null, id);
  if (res.changes === 0) {
    const exists = deps.db.prepare("SELECT 1 FROM requests WHERE id = ?").get(id);
    throw new AppError(exists ? "already_processed" : "not_found");
  }
  log("request.declined", { request: id });
}

export function pendingCount(deps: Deps): number {
  return (deps.db.prepare("SELECT COUNT(*) AS n FROM requests WHERE status='pending'").get() as { n: number }).n;
}
