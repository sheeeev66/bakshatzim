import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeDb, useDatabase } from "./support/harness";

const cookieStore = new Map<string, string>();
let requestHeaders = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieStore.has(name) ? { value: cookieStore.get(name) } : undefined),
    delete: (name: string) => cookieStore.delete(name),
  }),
  headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/google", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google")>()),
  accessToken: vi.fn(),
  insertEvent: vi.fn(),
  deleteEvent: vi.fn(),
}));

const google = await import("@/lib/google");
const actions = await import("@/app/actions");
const { createSession, SESSION_COOKIE } = await import("@/lib/session");
const { createRequest } = await import("@/lib/requests");

const accessToken = vi.mocked(google.accessToken);
const insertEvent = vi.mocked(google.insertEvent);
const deleteEvent = vi.mocked(google.deleteEvent);

function form(values: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) for (const v of [value].flat()) data.append(key, v);
  return data;
}

/** Runs an action that always ends in redirect() and returns where it redirected. */
async function redirected(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const match = /^REDIRECT:(.*)$/.exec((error as Error).message);
    if (match) return match[1];
    throw error;
  }
  throw new Error("expected a redirect");
}

const future = () => new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

describeDb("server actions (real Postgres, Google faked)", () => {
  const ctx = useDatabase();
  const row = async (id: string) => (await ctx.pool.query("select * from requests where id=$1", [id])).rows[0];
  const count = async () => (await ctx.pool.query("select count(*)::int n from requests")).rows[0].n as number;
  async function seed(overrides: Record<string, unknown> = {}) {
    const { name = "דנה", date = "2026-07-01", status = "pending", event_added = false } = overrides as never;
    return (
      await ctx.pool.query(
        "insert into requests (name,date,reason,status,event_added) values ($1,$2,'סיבה',$3,$4) returning id",
        [name, date, status, event_added],
      )
    ).rows[0].id as string;
  }
  const signIn = async () => {
    const { token } = await createSession("REFRESH");
    cookieStore.set(SESSION_COOKIE, token);
  };

  beforeEach(() => {
    cookieStore.clear();
    requestHeaders = new Map([["x-forwarded-for", "203.0.113.7"]]);
    vi.resetAllMocks();
    accessToken.mockResolvedValue("ACCESS");
    insertEvent.mockResolvedValue(undefined);
    deleteEvent.mockResolvedValue(undefined);
  });

  describe("submitRequest (public)", () => {
    const valid = () => form({ name: "דנה כהן", date: future(), reason: "אירוע" });
    const submit = (data: FormData) => actions.submitRequest({ status: "idle" }, data);

    it("stores a pending request with a hashed, peppered IP", async () => {
      expect(await submit(valid())).toEqual({ status: "ok" });
      const [saved] = (await ctx.pool.query("select * from requests")).rows;
      expect(saved).toMatchObject({ name: "דנה כהן", status: "pending", event_added: false });
      expect(saved.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(saved.ip_hash).not.toContain("203.0.113.7");
    });
    it("needs no login", async () => {
      expect(cookieStore.size).toBe(0);
      expect((await submit(valid())).status).toBe("ok");
    });
    it("shows an error, keeps the typed values, and stores nothing when invalid", async () => {
      const result = await submit(form({ name: "", date: future(), reason: "x" }));
      expect(result).toMatchObject({ status: "error", values: { reason: "x" } });
      expect(await count()).toBe(0);
    });
    it("silently drops honeypot submissions", async () => {
      expect(await submit(form({ name: "bot", date: future(), reason: "spam", website: "http://spam" }))).toEqual({ status: "ok" });
      expect(await count()).toBe(0);
    });
    it("limits each IP to 5 requests per hour, but not other IPs", async () => {
      for (let i = 0; i < 5; i++) expect((await submit(valid())).status).toBe("ok");
      expect((await submit(valid())).status).toBe("error");
      expect(await count()).toBe(5);
      requestHeaders = new Map([["x-forwarded-for", "198.51.100.9"]]);
      expect((await submit(valid())).status).toBe("ok");
    });
    it("uses the first address of x-forwarded-for, so a client cannot dodge the limit by appending", async () => {
      for (let i = 0; i < 5; i++) await submit(valid());
      requestHeaders = new Map([["x-forwarded-for", "203.0.113.7, 10.0.0.1"]]);
      expect((await submit(valid())).status).toBe("error");
    });
    it("does not rate-limit when the IP is unknown (cannot tell visitors apart)", async () => {
      requestHeaders = new Map();
      for (let i = 0; i < 6; i++) expect((await submit(valid())).status).toBe("ok");
    });
    it("stops accepting when 500 requests are already pending", async () => {
      await ctx.pool.query("insert into requests (name,date,reason) select 'n','2026-07-01','r' from generate_series(1,500)");
      expect(await submit(valid())).toMatchObject({ status: "error" });
      expect(await count()).toBe(500);
    });
    it("lets declined and accepted requests not count towards the pending cap", async () => {
      await ctx.pool.query("insert into requests (name,date,reason,status) select 'n','2026-07-01','r','declined' from generate_series(1,500)");
      expect((await submit(valid())).status).toBe("ok");
    });
  });

  describe("authorization: every owner action refuses without a valid session", () => {
    const calls: [string, () => Promise<unknown>][] = [
      ["decide", () => actions.decide(form({ id: "00000000-0000-4000-8000-000000000001", decision: "accept" }))],
      ["addEvent", () => actions.addEvent(form({ id: "00000000-0000-4000-8000-000000000001" }))],
      ["undo", () => actions.undo(form({ id: "00000000-0000-4000-8000-000000000001" }))],
      ["deleteMany", () => actions.deleteMany(form({ ids: ["00000000-0000-4000-8000-000000000001"] }))],
    ];
    for (const [name, run] of calls) {
      it(`${name}: no cookie`, async () => {
        const id = await seed();
        await ctx.pool.query("update requests set id=$1 where id=$2", ["00000000-0000-4000-8000-000000000001", id]);
        expect(await redirected(run)).toBe("/admin");
        expect(insertEvent).not.toHaveBeenCalled();
        expect(deleteEvent).not.toHaveBeenCalled();
        expect((await row("00000000-0000-4000-8000-000000000001")).status).toBe("pending");
      });
      it(`${name}: forged and expired cookies`, async () => {
        const id = await seed();
        await ctx.pool.query("update requests set id=$1 where id=$2", ["00000000-0000-4000-8000-000000000001", id]);
        cookieStore.set(SESSION_COOKIE, "forged-token");
        expect(await redirected(run)).toBe("/admin");
        await signIn();
        await ctx.pool.query("update sessions set expires_at = now() - interval '1 second'");
        expect(await redirected(run)).toBe("/admin");
        expect(await count()).toBe(1);
        expect((await row("00000000-0000-4000-8000-000000000001")).status).toBe("pending");
      });
    }
  });

  describe("decide", () => {
    beforeEach(signIn);
    const back = "/admin?status=pending&q=%D7%93";

    it("accept: marks accepted, creates the event, returns to the same view", async () => {
      const id = await seed({ name: "דנה", date: "2026-07-01" });
      const to = await redirected(() => actions.decide(form({ id, decision: "accept", back })));
      expect(to).toBe("/admin?status=pending&q=%D7%93&n=accepted");
      expect(await row(id)).toMatchObject({ status: "accepted", event_added: true });
      expect(accessToken).toHaveBeenCalledWith("REFRESH");
      expect(insertEvent).toHaveBeenCalledWith("ACCESS", { id: google.eventId(id), name: "דנה", date: "2026-07-01", reason: "סיבה" });
    });
    it("accept: keeps it accepted but flags the missing event when Google fails", async () => {
      const id = await seed();
      insertEvent.mockRejectedValue(new Error("boom"));
      expect(await redirected(() => actions.decide(form({ id, decision: "accept" })))).toBe("/admin?n=accepted_no_event");
      expect(await row(id)).toMatchObject({ status: "accepted", event_added: false });
    });
    it("accept: same when the token refresh fails (revoked access)", async () => {
      const id = await seed();
      accessToken.mockRejectedValue(new Error("invalid_grant"));
      await redirected(() => actions.decide(form({ id, decision: "accept" })));
      expect(await row(id)).toMatchObject({ status: "accepted", event_added: false });
      expect(insertEvent).not.toHaveBeenCalled();
    });
    it("decline: never touches the calendar", async () => {
      const id = await seed();
      expect(await redirected(() => actions.decide(form({ id, decision: "decline", back })))).toBe("/admin?status=pending&q=%D7%93&n=declined");
      expect((await row(id)).status).toBe("declined");
      expect(accessToken).not.toHaveBeenCalled();
    });
    it("a second click or stale page cannot decide twice or create a second event", async () => {
      const id = await seed();
      await redirected(() => actions.decide(form({ id, decision: "accept" })));
      expect(await redirected(() => actions.decide(form({ id, decision: "accept" })))).toBe("/admin?n=stale");
      expect(await redirected(() => actions.decide(form({ id, decision: "decline" })))).toBe("/admin?n=stale");
      expect(insertEvent).toHaveBeenCalledTimes(1);
      expect((await row(id)).status).toBe("accepted");
    });
    it("two simultaneous accepts create exactly one event", async () => {
      const id = await seed();
      await Promise.all([
        redirected(() => actions.decide(form({ id, decision: "accept" }))),
        redirected(() => actions.decide(form({ id, decision: "accept" }))),
      ]);
      expect(insertEvent).toHaveBeenCalledTimes(1);
    });
    it("ignores malformed ids and unknown decisions", async () => {
      const id = await seed();
      for (const data of [
        form({ id: "not-a-uuid", decision: "accept" }),
        form({ id: "1' or '1'='1", decision: "decline" }),
        form({ id, decision: "delete" }),
        form({ id }),
        form({}),
      ]) {
        expect(await redirected(() => actions.decide(data))).toBe("/admin?n=stale");
      }
      expect((await row(id)).status).toBe("pending");
    });
    it("only redirects to /admin paths (no open redirect through the back field)", async () => {
      const id = await seed();
      for (const evil of ["https://evil.example", "//evil.example", "/adminx", "/admin/../evil", "javascript:alert(1)", "/"]) {
        await ctx.pool.query("update requests set status='pending', event_added=false");
        const to = await redirected(() => actions.decide(form({ id, decision: "decline", back: evil })));
        expect(to, evil).toMatch(/^\/admin\?n=declined$/);
      }
    });
  });

  describe("addEvent (retry for accepted requests)", () => {
    beforeEach(signIn);
    it("adds the missing event and flips the flag", async () => {
      const id = await seed({ status: "accepted", event_added: false });
      expect(await redirected(() => actions.addEvent(form({ id })))).toBe("/admin?n=event_added");
      expect((await row(id)).event_added).toBe(true);
      expect(insertEvent).toHaveBeenCalledWith("ACCESS", { id: google.eventId(id), name: "דנה", date: "2026-07-01", reason: "סיבה" });
    });
    it("can fail and then succeed on retry", async () => {
      const id = await seed({ status: "accepted" });
      insertEvent.mockRejectedValueOnce(new Error("down"));
      expect(await redirected(() => actions.addEvent(form({ id })))).toBe("/admin?n=event_failed");
      expect((await row(id)).event_added).toBe(false);
      expect(await redirected(() => actions.addEvent(form({ id })))).toBe("/admin?n=event_added");
      expect((await row(id)).event_added).toBe(true);
    });
    it("refuses requests that are not accepted, or do not exist", async () => {
      const pending = await seed();
      const declined = await seed({ status: "declined" });
      for (const id of [pending, declined, "00000000-0000-4000-8000-000000000009", "junk"]) {
        expect(await redirected(() => actions.addEvent(form({ id })))).toBe("/admin?n=stale");
      }
      expect(insertEvent).not.toHaveBeenCalled();
    });
  });

  describe("undo", () => {
    beforeEach(signIn);
    it("accepted -> pending removes the calendar event first", async () => {
      const id = await seed({ status: "accepted", event_added: true });
      expect(await redirected(() => actions.undo(form({ id })))).toBe("/admin?n=undone");
      expect(deleteEvent).toHaveBeenCalledWith("ACCESS", google.eventId(id));
      expect(await row(id)).toMatchObject({ status: "pending", event_added: false });
    });
    it("keeps the request accepted if the event cannot be deleted, so list and calendar agree", async () => {
      const id = await seed({ status: "accepted", event_added: true });
      deleteEvent.mockRejectedValue(new Error("down"));
      expect(await redirected(() => actions.undo(form({ id })))).toBe("/admin?n=undo_failed");
      expect(await row(id)).toMatchObject({ status: "accepted", event_added: true });
    });
    it("also tries to delete when the event flag is false (an earlier insert may have succeeded unnoticed)", async () => {
      const id = await seed({ status: "accepted", event_added: false });
      await redirected(() => actions.undo(form({ id })));
      expect(deleteEvent).toHaveBeenCalledTimes(1);
      expect((await row(id)).status).toBe("pending");
    });
    it("declined -> pending needs no calendar access", async () => {
      const id = await seed({ status: "declined" });
      expect(await redirected(() => actions.undo(form({ id })))).toBe("/admin?n=undone");
      expect(accessToken).not.toHaveBeenCalled();
      expect((await row(id)).status).toBe("pending");
    });
    it("a pending or missing request is stale", async () => {
      const id = await seed();
      expect(await redirected(() => actions.undo(form({ id })))).toBe("/admin?n=stale");
      expect(await redirected(() => actions.undo(form({ id: "00000000-0000-4000-8000-000000000009" })))).toBe("/admin?n=stale");
    });
    it("undo then accept again puts the event back (full round trip)", async () => {
      const id = await seed();
      await redirected(() => actions.decide(form({ id, decision: "accept" })));
      await redirected(() => actions.undo(form({ id })));
      await redirected(() => actions.decide(form({ id, decision: "accept" })));
      expect(insertEvent).toHaveBeenCalledTimes(2);
      expect(insertEvent.mock.calls[0][1].id).toBe(insertEvent.mock.calls[1][1].id);
      expect(await row(id)).toMatchObject({ status: "accepted", event_added: true });
    });
  });

  describe("deleteMany", () => {
    beforeEach(signIn);
    it("deletes only the selected requests and leaves calendar events alone", async () => {
      const [a, b, c] = [await seed({ name: "a" }), await seed({ name: "b", status: "accepted", event_added: true }), await seed({ name: "c" })];
      expect(await redirected(() => actions.deleteMany(form({ ids: [a, b], back: "/admin?status=accepted" })))).toBe("/admin?status=accepted&n=deleted");
      expect(await row(a)).toBeUndefined();
      expect(await row(b)).toBeUndefined();
      expect(await row(c)).toBeDefined();
      expect(deleteEvent).not.toHaveBeenCalled();
    });
    it("reports an empty selection and ignores junk ids", async () => {
      const id = await seed();
      expect(await redirected(() => actions.deleteMany(form({})))).toBe("/admin?n=none_selected");
      expect(await redirected(() => actions.deleteMany(form({ ids: ["x", "' or true --", ""] })))).toBe("/admin?n=none_selected");
      expect(await row(id)).toBeDefined();
    });
    it("does not fail when some selected ids are already gone", async () => {
      const id = await seed();
      expect(await redirected(() => actions.deleteMany(form({ ids: [id, "00000000-0000-4000-8000-000000000009"] })))).toBe("/admin?n=deleted");
    });
  });

  describe("logout", () => {
    it("ends the session so the old cookie stops working", async () => {
      await signIn();
      const token = cookieStore.get(SESSION_COOKIE)!;
      expect(await redirected(() => actions.logout())).toBe("/admin");
      expect((await ctx.pool.query("select 1 from sessions")).rows).toHaveLength(0);
      cookieStore.set(SESSION_COOKIE, token);
      const id = await seed();
      expect(await redirected(() => actions.decide(form({ id, decision: "decline" })))).toBe("/admin");
      expect((await row(id)).status).toBe("pending");
    });
  });
});
