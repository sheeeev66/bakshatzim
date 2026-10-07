import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeDb, useDatabase } from "./support/harness";

const store = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (store.has(name) ? { value: store.get(name) } : undefined),
    delete: (name: string) => store.delete(name),
  }),
}));

const { createRequest, countByStatus, countFromIpSince, listRequests, getRequest, acceptedDates, transition, markEventAdded, removeRequests, likePattern } =
  await import("@/lib/requests");
const { createSession, getOwner, endSession, SESSION_COOKIE } = await import("@/lib/session");

describeDb("requests and sessions (real Postgres)", () => {
  const ctx = useDatabase();
  const base = { name: "דנה", date: "2026-07-01", reason: "סיבה" };
  const ids = async () => (await ctx.pool.query("select id from requests order by created_at")).rows.map((r) => r.id as string);

  it("creates pending requests and counts by status", async () => {
    await createRequest(base, null);
    await createRequest({ ...base, name: "רון" }, "h1");
    expect(await countByStatus()).toEqual({ pending: 2, accepted: 0, declined: 0 });
  });

  it("enforces the schema checks even if the app were bypassed", async () => {
    await expect(ctx.pool.query("insert into requests (name,date,reason) values ('  ','2026-07-01','x')")).rejects.toThrow();
    await expect(ctx.pool.query("insert into requests (name,date,reason,status) values ('a','2026-07-01','x','bogus')")).rejects.toThrow();
    await expect(ctx.pool.query("insert into requests (name,date,reason,event_added) values ('a','2026-07-01','x',true)")).rejects.toThrow();
  });

  it("counts per-IP submissions only inside the time window", async () => {
    await createRequest(base, "ip1");
    await createRequest(base, "ip1");
    await createRequest(base, "ip2");
    await ctx.pool.query("update requests set created_at = now() - interval '2 hours' where ip_hash='ip1' and id = (select id from requests where ip_hash='ip1' limit 1)");
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    expect(await countFromIpSince("ip1", hourAgo)).toBe(1);
    expect(await countFromIpSince("ip2", hourAgo)).toBe(1);
    expect(await countFromIpSince("nobody", hourAgo)).toBe(0);
  });

  it("lists by status, soonest date first for pending", async () => {
    await createRequest({ ...base, name: "late", date: "2026-09-01" }, null);
    await createRequest({ ...base, name: "soon", date: "2026-07-01" }, null);
    expect((await listRequests("pending", "")).map((r) => r.name)).toEqual(["soon", "late"]);
    expect(await listRequests("accepted", "")).toEqual([]);
  });

  describe("search by name", () => {
    beforeEach(async () => {
      for (const name of ["דנה כהן", "Dana Levi", "100% sure", "a_b", "axb", "back\\slash", "O'Brien (jr), x"]) await createRequest({ ...base, name }, null);
    });
    const names = async (q: string) => (await listRequests("pending", q)).map((r) => r.name).sort();

    it("matches substrings case-insensitively", async () => {
      expect(await names("כהן")).toEqual(["דנה כהן"]);
      expect(await names("dana")).toEqual(["Dana Levi"]);
      expect(await names("LEV")).toEqual(["Dana Levi"]);
    });
    it("treats % _ and \\ literally, not as wildcards", async () => {
      expect(await names("%")).toEqual(["100% sure"]);
      expect(await names("a_b")).toEqual(["a_b"]); // would also match "axb" if _ were a wildcard
      expect(await names("\\")).toEqual(["back\\slash"]);
    });
    it("handles quotes, commas and parentheses", async () => {
      expect(await names("O'Brien (jr), x")).toEqual(["O'Brien (jr), x"]);
    });
    it("returns nothing for no match", async () => {
      expect(await names("zzz")).toEqual([]);
    });
    it("builds an escaped LIKE pattern", () => {
      expect(likePattern("a%b_c\\d")).toBe("%a\\%b\\_c\\\\d%");
    });
  });

  describe("transition", () => {
    it("moves only from an allowed status, and only once", async () => {
      await createRequest(base, null);
      const [id] = await ids();
      expect(await transition(id, ["pending"], "accepted")).toMatchObject({ status: "accepted", event_added: false });
      expect(await transition(id, ["pending"], "declined")).toBeNull(); // double click / stale page
      expect((await getRequest(id))?.status).toBe("accepted");
    });
    it("resets event_added when leaving accepted (satisfying the schema check)", async () => {
      await createRequest(base, null);
      const [id] = await ids();
      await transition(id, ["pending"], "accepted");
      await markEventAdded(id);
      expect((await getRequest(id))?.event_added).toBe(true);
      expect(await transition(id, ["accepted"], "pending")).toMatchObject({ status: "pending", event_added: false });
    });
    it("returns null for unknown ids", async () => {
      expect(await transition("00000000-0000-4000-8000-000000000000", ["pending"], "accepted")).toBeNull();
      expect(await getRequest("00000000-0000-4000-8000-000000000000")).toBeNull();
    });
  });

  it("markEventAdded only affects accepted requests", async () => {
    await createRequest(base, null);
    const [id] = await ids();
    await markEventAdded(id); // pending: the schema check would reject true, so it must be a no-op
    expect((await getRequest(id))?.event_added).toBe(false);
  });

  it("acceptedDates reports dates that already have an accepted request", async () => {
    await createRequest({ ...base, date: "2026-07-01" }, null);
    await createRequest({ ...base, date: "2026-07-02" }, null);
    const [first] = await ids();
    await transition(first, ["pending"], "accepted");
    expect([...(await acceptedDates(["2026-07-01", "2026-07-02", "2026-07-03"]))]).toEqual(["2026-07-01"]);
    expect((await acceptedDates([])).size).toBe(0);
  });

  it("removeRequests deletes exactly the chosen rows", async () => {
    for (const n of ["a", "b", "c"]) await createRequest({ ...base, name: n }, null);
    const [a, b] = await ids();
    expect(await removeRequests([a, b, "00000000-0000-4000-8000-000000000000"])).toBe(2);
    expect((await listRequests("pending", "")).map((r) => r.name)).toEqual(["c"]);
  });

  describe("owner session", () => {
    beforeEach(() => store.clear());

    it("stores only a hash of the token and resolves the owner from the cookie", async () => {
      const { token } = await createSession("REFRESH");
      const rows = (await ctx.pool.query("select * from sessions")).rows;
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows[0])).not.toContain(token);
      store.set(SESSION_COOKIE, token);
      expect(await getOwner()).toEqual({ refreshToken: "REFRESH" });
    });
    it("rejects a missing, wrong or expired token", async () => {
      expect(await getOwner()).toBeNull();
      const { token } = await createSession("R");
      store.set(SESSION_COOKIE, token + "x");
      expect(await getOwner()).toBeNull();
      store.set(SESSION_COOKIE, token);
      await ctx.pool.query("update sessions set expires_at = now() - interval '1 second'");
      expect(await getOwner()).toBeNull();
    });
    it("purges expired sessions when a new one is created, and logout removes the row", async () => {
      await createSession("old");
      await ctx.pool.query("update sessions set expires_at = now() - interval '1 day'");
      const { token } = await createSession("new");
      expect((await ctx.pool.query("select refresh_token from sessions")).rows).toEqual([{ refresh_token: "new" }]);
      store.set(SESSION_COOKIE, token);
      await endSession();
      expect((await ctx.pool.query("select 1 from sessions")).rows).toHaveLength(0);
      expect(store.has(SESSION_COOKIE)).toBe(false);
    });
  });
});
