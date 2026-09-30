import { beforeEach, describe, expect, it } from "vitest";
import { connectionStatus, getConnection, completeConnect, startConnect, selectCalendar } from "../src/lib/connection";
import { AppError } from "../src/lib/deps";
import { openDb } from "../src/lib/db";
import { GoogleError } from "../src/lib/google/types";
import { acceptRequest, declineRequest, submitRequest, getAdminRequest } from "../src/lib/requests";
import { eventIdFor, processSync, retrySync, runDueSyncs } from "../src/lib/sync";
import { connectCalendar, key, makeEnv, T0, type Env } from "./helpers";

let env: Env;
const TEAM = "team@example.test";

function pending(date = "2026-10-05", name = "דני", reason = "סודי-לא-ליומן") {
  const r = submitRequest(env.deps, env.alice, { name, date, reason }, key());
  if (!r.ok) throw new Error("submit");
  return r.id;
}
const syncRow = (id: string) =>
  env.deps.db.prepare("SELECT * FROM calendar_sync WHERE request_id=?").get(id) as Record<string, unknown> | undefined;

beforeEach(async () => {
  env = await makeEnv();
});

describe("acceptance", () => {
  it("creates exactly one all-day event on the right date with an exclusive end and no private reason", async () => {
    const id = pending("2026-12-31");
    acceptRequest(env.deps, env.admin, id);
    expect(syncRow(id)).toMatchObject({ status: "pending", calendar_id: TEAM });
    expect(await processSync(env.deps, id)).toBe("synced");

    const events = env.google.eventsOn(TEAM);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      summary: "בקש״צ — דני",
      date: "2026-12-31",
      endDateExclusive: "2027-01-01",
      id: eventIdFor(id),
    });
    expect(JSON.stringify(events[0])).not.toContain("סודי-לא-ליומן");
    expect(events[0].description).not.toContain("סודי");
    expect(env.google.eventsOn("primary@example.test")).toHaveLength(0); // not the primary calendar
    expect(syncRow(id)).toMatchObject({ status: "synced", last_error_code: null });
    const view = getAdminRequest(env.deps, env.admin, id)!;
    expect(view).toMatchObject({ status: "accepted", sync_status: "synced", reviewer_email: "admin@example.com" });
    expect(view.reviewed_at).toBeTruthy();
  });

  it("event id satisfies Google's base32hex rule", () => {
    expect(eventIdFor(crypto.randomUUID())).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it("repeated and sequential approvals process once", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    expect(() => acceptRequest(env.deps, env.admin, id)).toThrow(AppError);
    expect(() => declineRequest(env.deps, env.admin, id)).toThrow(/already_processed/);
    await processSync(env.deps, id);
    await processSync(env.deps, id);
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    expect(env.deps.db.prepare("SELECT COUNT(*) n FROM calendar_sync").get()).toEqual({ n: 1 });
  });

  it("concurrent approval attempts on separate connections: one wins, one event", async () => {
    const id = pending();
    const other = openDb(env.file);
    const deps2 = { ...env.deps, db: other };
    const results = await Promise.allSettled([
      Promise.resolve().then(() => acceptRequest(env.deps, env.admin, id)),
      Promise.resolve().then(() => acceptRequest(deps2, env.admin, id)),
      Promise.resolve().then(() => acceptRequest(env.deps, env.admin, id)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(2);
    await Promise.all([processSync(env.deps, id), processSync(deps2, id), processSync(env.deps, id)]);
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    other.close();
  });

  it("concurrent accept and decline: exactly one decision", () => {
    const id = pending();
    const r = [
      () => acceptRequest(env.deps, env.admin, id),
      () => declineRequest(env.deps, env.admin, id, "no"),
    ].map((f) => {
      try {
        f();
        return "ok";
      } catch {
        return "err";
      }
    });
    expect(r.sort()).toEqual(["err", "ok"]);
  });

  it("concurrent sync attempts (lease) create one event", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    const out = await Promise.all([processSync(env.deps, id), processSync(env.deps, id), processSync(env.deps, id)]);
    expect(out.filter((o) => o === "synced")).toHaveLength(1);
    expect(env.google.insertCalls).toBe(1);
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
  });

  it("requires a connected, selected calendar to accept, but declining still works", () => {
    const id = pending();
    env.deps.db.prepare("UPDATE google_connection SET calendar_id=NULL").run();
    expect(() => acceptRequest(env.deps, env.admin, id)).toThrow(/calendar_not_ready/);
    expect(env.deps.db.prepare("SELECT status FROM requests WHERE id=?").get(id)).toEqual({ status: "pending" });
    env.deps.db.prepare("DELETE FROM google_connection").run();
    expect(() => acceptRequest(env.deps, env.admin, id)).toThrow(/calendar_not_ready/);
    declineRequest(env.deps, env.admin, id, "אין אפשרות");
    const v = getAdminRequest(env.deps, env.admin, id)!;
    expect(v).toMatchObject({ status: "declined", decline_reason: "אין אפשרות", sync_status: null });
  });

  it("declining never creates an event or a sync task", async () => {
    const id = pending();
    declineRequest(env.deps, env.admin, id);
    expect(syncRow(id)).toBeUndefined();
    expect(await processSync(env.deps, id)).toBe("noop");
    expect(env.google.insertCalls).toBe(0);
    expect(env.google.events.size).toBe(0);
  });

  it("a later calendar change does not redirect an existing task", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    await selectCalendar(env.deps, env.admin, "primary@example.test");
    await processSync(env.deps, id);
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    expect(env.google.eventsOn("primary@example.test")).toHaveLength(0);
  });
});

describe("failure, retry and idempotency", () => {
  it("keeps the decision, shows failure, and a retry succeeds without duplicates", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    env.google.faults.failInsert.push(new GoogleError("forbidden", "forbidden"));
    expect(await processSync(env.deps, id)).toBe("failed");
    expect(getAdminRequest(env.deps, env.admin, id)).toMatchObject({ status: "accepted", sync_status: "failed", sync_error_code: "calendar_forbidden" });
    expect(syncRow(id)!.next_attempt_at).toBeNull(); // not auto-retried: needs a human

    expect(await retrySync(env.deps, env.admin, id)).toBe("synced");
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    expect(getAdminRequest(env.deps, env.admin, id)!.sync_status).toBe("synced");
  });

  it("a timeout AFTER Google created the event does not duplicate on retry", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    env.google.faults.timeoutAfterCreate = 1;
    expect(await processSync(env.deps, id)).toBe("failed");
    expect(env.google.eventsOn(TEAM)).toHaveLength(1); // it exists at Google, app doesn't know
    expect(syncRow(id)).toMatchObject({ status: "failed", last_error_code: "network" });
    expect(syncRow(id)!.next_attempt_at).toBeTruthy(); // scheduled auto retry

    expect(await retrySync(env.deps, env.admin, id)).toBe("synced");
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    expect(env.google.insertCalls).toBe(1); // reconcile found it; no second insert
  });

  it("even if the reconcile lookup were skipped, Google's 409 is treated as success", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    await env.google.insertEvent("t", TEAM, {
      id: eventIdFor(id), summary: "x", description: "", date: "2026-10-05", endDateExclusive: "2026-10-06", requestId: id,
    });
    expect(await processSync(env.deps, id)).toBe("synced"); // attempts==1 -> insert -> 409 -> get
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
  });

  it("a process crash after event creation is reconciled by the background worker", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    // Simulate: attempt claimed (lease + attempts=1), event created, process died before saving.
    env.deps.db.prepare("UPDATE calendar_sync SET attempts=1, lease_until=? WHERE request_id=?").run(new Date(T0.getTime() + 60_000).toISOString(), id);
    await env.google.insertEvent("t", TEAM, {
      id: eventIdFor(id), summary: "בקש״צ — דני", description: "", date: "2026-10-05", endDateExclusive: "2026-10-06", requestId: id,
    });
    expect(await runDueSyncs(env.deps)).toBe(0); // lease still held
    env.clock.now = new Date(T0.getTime() + 5 * 60_000); // lease expired
    expect(await runDueSyncs(env.deps)).toBe(1);
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
    expect(env.google.insertCalls).toBe(1);
    expect(syncRow(id)!.status).toBe("synced");
  });

  it("the worker ignores brand-new tasks (inline attempt owns them) and retries failed ones after backoff", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    expect(await runDueSyncs(env.deps)).toBe(0);
    env.clock.now = new Date(T0.getTime() + 60_000);
    env.google.faults.failInsert.push(new GoogleError("transient", "x"));
    expect(await runDueSyncs(env.deps)).toBe(1);
    expect(syncRow(id)!.status).toBe("failed");
    expect(await runDueSyncs(env.deps)).toBe(0); // backoff not elapsed
    env.clock.now = new Date(T0.getTime() + 10 * 60_000);
    expect(await runDueSyncs(env.deps)).toBe(1);
    expect(syncRow(id)!.status).toBe("synced");
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
  });

  it("restores an event that was deleted from the calendar instead of duplicating it", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    env.google.faults.timeoutAfterCreate = 1;
    await processSync(env.deps, id);
    env.google.cancel(TEAM, eventIdFor(id)); // user deleted it in Google Calendar meanwhile
    expect(await retrySync(env.deps, env.admin, id)).toBe("synced");
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
  });

  it("retry is admin-only and only for failed tasks", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    await expect(retrySync(env.deps, env.alice, id)).rejects.toThrow(/forbidden/);
    await expect(retrySync(env.deps, env.admin, id)).rejects.toThrow(/not_failed/);
    await expect(retrySync(env.deps, env.admin, "nope")).rejects.toThrow(/not_found/);
  });
});

describe("revoked Google access", () => {
  it("marks the connection for reconnect, keeps the decision, and recovers after reconnecting", async () => {
    const id = pending();
    acceptRequest(env.deps, env.admin, id);
    env.google.faults.revoked = true;
    expect(await processSync(env.deps, id)).toBe("failed");
    expect(connectionStatus(env.deps).state).toBe("needs_reconnect");
    expect(getConnection(env.deps)!.refresh_token_enc).toBeNull(); // dead credentials dropped
    expect(getAdminRequest(env.deps, env.admin, id)).toMatchObject({ status: "accepted", sync_status: "failed", sync_error_code: "auth_revoked" });

    // New approvals are blocked until reconnect, declines are not.
    const other = pending("2026-10-06");
    expect(() => acceptRequest(env.deps, env.admin, other)).toThrow(/calendar_not_ready/);
    declineRequest(env.deps, env.admin, other);

    env.google.faults.revoked = false;
    const { state } = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
    expect(connectionStatus(env.deps).state).toBe("ready"); // same account -> calendar kept
    env.clock.now = new Date(T0.getTime() + 1000);
    expect(await runDueSyncs(env.deps)).toBe(1); // auth-failed tasks resume automatically
    expect(env.google.eventsOn(TEAM)).toHaveLength(1);
  });
});
