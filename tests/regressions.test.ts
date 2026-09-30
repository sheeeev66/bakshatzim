import { beforeEach, describe, expect, it } from "vitest";
import { getAccessToken } from "../src/lib/connection";
import { GoogleError } from "../src/lib/google/types";
import { acceptRequest, submitRequest } from "../src/lib/requests";
import { processSync, runDueSyncs } from "../src/lib/sync";
import { completeConnect, startConnect } from "../src/lib/connection";
import { key, makeEnv, T0, type Env } from "./helpers";

let env: Env;
beforeEach(async () => {
  env = await makeEnv();
});
function accepted(date = "2026-10-05") {
  const r = submitRequest(env.deps, env.alice, { name: "x", date, reason: "y" }, key());
  if (!r.ok) throw new Error();
  acceptRequest(env.deps, env.admin, r.id);
  return r.id;
}

describe("review regressions", () => {
  it("one broken sync row does not starve the rest of the worker pass, nor keep its lease", async () => {
    const bad = accepted("2026-10-05");
    const good = accepted("2026-10-06");
    // Corrupt the invariant for the first row (older created_at sorts first).
    env.deps.db.prepare("PRAGMA foreign_keys = OFF").run();
    env.deps.db.prepare("UPDATE requests SET status='pending', reviewed_by=NULL, reviewed_at=NULL WHERE id=?").run(bad);
    env.clock.now = new Date(T0.getTime() + 60_000);
    env.deps.db.prepare("UPDATE calendar_sync SET created_at=? WHERE request_id=?").run(new Date(T0.getTime() - 1000).toISOString(), bad);
    await runDueSyncs(env.deps);
    expect(env.deps.db.prepare("SELECT status, lease_until FROM calendar_sync WHERE request_id=?").get(bad)).toMatchObject({ status: "failed", lease_until: null });
    expect(env.deps.db.prepare("SELECT status FROM calendar_sync WHERE request_id=?").get(good)).toEqual({ status: "synced" });
    expect(env.google.eventsOn("team@example.test")).toHaveLength(1);
  });

  it("a token-decryption failure is not cached: fixing the key recovers without a restart", async () => {
    const good = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64"); // wrong key
    env.deps.db.prepare("UPDATE google_connection SET access_expires_at=NULL").run(); // force refresh path
    await expect(getAccessToken(env.deps)).rejects.toThrow();
    process.env.TOKEN_ENCRYPTION_KEY = good;
    await expect(getAccessToken(env.deps)).resolves.toMatch(/^mock-access/);
  });

  it("reconnecting re-arms syncs that failed on calendar access, not just revoked auth", async () => {
    const id = accepted();
    env.google.faults.failInsert.push(new GoogleError("not_found", "nf"));
    await processSync(env.deps, id);
    expect(env.deps.db.prepare("SELECT last_error_code c, next_attempt_at n FROM calendar_sync").get()).toEqual({ c: "calendar_not_found", n: null });
    const { state } = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
    env.clock.now = new Date(T0.getTime() + 1000);
    expect(await runDueSyncs(env.deps)).toBe(1);
    expect(env.google.eventsOn("team@example.test")).toHaveLength(1);
  });
});
