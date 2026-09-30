import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../src/lib/deps";
import { getAdminRequest, getOwnRequest, listAdminRequests, listOwnRequests, submitRequest, acceptRequest, declineRequest } from "../src/lib/requests";
import { key, makeEnv, type Env } from "./helpers";

let env: Env;
beforeEach(async () => {
  env = await makeEnv();
});
const input = { name: "דני", date: "2026-10-05", reason: "סיבה פרטית" };

describe("submission", () => {
  it("persists a pending request tied to the authenticated user, and lists it for them", () => {
    const r = submitRequest(env.deps, env.alice, input, key());
    expect(r.ok).toBe(true);
    const mine = listOwnRequests(env.deps, env.alice);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ name: "דני", status: "pending", sync_status: null });
    const admin = listAdminRequests(env.deps, env.admin, { status: "all" });
    expect(admin.rows).toHaveLength(1);
    expect(admin.rows[0].requester_email).toBe("alice@example.com");
  });

  it("collapses retries carrying the same submission key into one request", () => {
    const k = key();
    const a = submitRequest(env.deps, env.alice, input, k);
    const b = submitRequest(env.deps, env.alice, input, k);
    expect(a.ok && b.ok && a.id === b.id && b.duplicate).toBe(true);
    expect(listOwnRequests(env.deps, env.alice)).toHaveLength(1);
  });

  it("does not merge separate legitimate requests with identical fields", () => {
    submitRequest(env.deps, env.alice, input, key());
    submitRequest(env.deps, env.alice, input, key());
    expect(listOwnRequests(env.deps, env.alice)).toHaveLength(2);
  });

  it("the same key from another user is a different request (keys are per-user)", () => {
    const k = key();
    submitRequest(env.deps, env.alice, input, k);
    submitRequest(env.deps, env.bob, input, k);
    expect(listOwnRequests(env.deps, env.bob)).toHaveLength(1);
    expect(listOwnRequests(env.deps, env.alice)).toHaveLength(1);
  });

  it("rejects invalid input on the server and stores nothing", () => {
    const r = submitRequest(env.deps, env.alice, { name: " ", date: "2026-09-29", reason: "" }, key());
    expect(r.ok).toBe(false);
    expect(listOwnRequests(env.deps, env.alice)).toHaveLength(0);
  });

  it("allows today in Jerusalem even when it is already tomorrow in UTC-? / still yesterday in UTC", () => {
    env.clock.now = new Date("2026-06-30T21:30:00Z"); // 00:30 on 1 July in Jerusalem
    expect(submitRequest(env.deps, env.alice, { ...input, date: "2026-07-01" }, key()).ok).toBe(true);
    expect(submitRequest(env.deps, env.alice, { ...input, date: "2026-06-30" }, key()).ok).toBe(false);
  });

  it("administrators cannot submit; malformed keys are refused", () => {
    expect(() => submitRequest(env.deps, env.admin, input, key())).toThrow(AppError);
    expect(() => submitRequest(env.deps, env.alice, input, "short")).toThrow(AppError);
  });

  it("stores markup as inert text", () => {
    const evil = { name: "<script>alert(1)</script>", date: "2026-10-05", reason: "<img src=x onerror=1>" };
    submitRequest(env.deps, env.alice, evil, key());
    expect(listOwnRequests(env.deps, env.alice)[0].name).toBe(evil.name); // escaped at render time by React
  });
});

describe("authorization", () => {
  it("a requester cannot read another user's request", () => {
    const r = submitRequest(env.deps, env.alice, input, key());
    if (!r.ok) throw new Error();
    expect(getOwnRequest(env.deps, env.bob, r.id)).toBeNull();
    expect(getOwnRequest(env.deps, env.alice, r.id)).not.toBeNull();
    expect(listOwnRequests(env.deps, env.bob)).toHaveLength(0);
  });

  it("a requester cannot use any administrator operation", () => {
    const r = submitRequest(env.deps, env.alice, input, key());
    if (!r.ok) throw new Error();
    expect(() => acceptRequest(env.deps, env.alice, r.id)).toThrow(/forbidden/);
    expect(() => declineRequest(env.deps, env.alice, r.id)).toThrow(/forbidden/);
    expect(() => listAdminRequests(env.deps, env.bob, {})).toThrow(/forbidden/);
    expect(() => getAdminRequest(env.deps, env.bob, r.id)).toThrow(/forbidden/);
    const row = env.deps.db.prepare("SELECT status FROM requests WHERE id=?").get(r.id);
    expect(row).toEqual({ status: "pending" });
  });

  it("a forged actor role is irrelevant because actors are loaded from sessions, and the DB allows one admin", () => {
    expect(() =>
      env.deps.db.prepare("UPDATE users SET role='admin' WHERE id=?").run(env.alice.id),
    ).toThrow(/UNIQUE/);
  });
});

describe("admin list", () => {
  it("puts pending first and supports status/date/name filters (with LIKE escaping)", () => {
    const ids = [
      submitRequest(env.deps, env.alice, { name: "דנה כהן", date: "2026-10-09", reason: "x" }, key()),
      submitRequest(env.deps, env.alice, { name: "100% יוסי", date: "2026-10-03", reason: "x" }, key()),
      submitRequest(env.deps, env.bob, { name: "רוני", date: "2026-10-20", reason: "x" }, key()),
    ].map((r) => (r.ok ? r.id : ""));
    declineRequest(env.deps, env.admin, ids[2], "לא מתאים");
    const all = listAdminRequests(env.deps, env.admin, { status: "all" }).rows;
    expect(all.map((r) => r.status)).toEqual(["pending", "pending", "declined"]);
    expect(all[0].name).toBe("100% יוסי"); // earliest requested date first among pending
    expect(listAdminRequests(env.deps, env.admin, { status: "declined" }).rows).toHaveLength(1);
    expect(listAdminRequests(env.deps, env.admin, { from: "2026-10-08", to: "2026-10-10" }).rows.map((r) => r.name)).toEqual(["דנה כהן"]);
    expect(listAdminRequests(env.deps, env.admin, { q: "100%" }).rows).toHaveLength(1);
    expect(listAdminRequests(env.deps, env.admin, { q: "%" }).rows).toHaveLength(1); // literal, not wildcard
    expect(listAdminRequests(env.deps, env.admin, {}).counts).toEqual({ pending: 2, accepted: 0, declined: 1 });
  });
});
