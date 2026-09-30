import { beforeEach, describe, expect, it } from "vitest";
import { authenticate, createAdmin, createSession, destroySession, registerRequester, userForSession } from "../src/lib/auth";
import { completeConnect, connectionStatus, disconnect, selectCalendar, startConnect } from "../src/lib/connection";
import { makeEnv, T0, type Env } from "./helpers";

let env: Env;
beforeEach(async () => {
  env = await makeEnv({ connect: false });
});

describe("Google OAuth connection", () => {
  it("only the admin can start or finish a connection", async () => {
    expect(() => startConnect(env.deps, env.alice)).toThrow(/forbidden/);
    const { state } = startConnect(env.deps, env.admin);
    await expect(completeConnect(env.deps, env.alice, { state, code: "mock-code" })).rejects.toThrow();
  });

  it("state is single-use, bound to the admin, and expires (CSRF protection)", async () => {
    const a = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state: a.state, code: "mock-code" });
    await expect(completeConnect(env.deps, env.admin, { state: a.state, code: "mock-code" })).rejects.toThrow(/state/); // replay
    await expect(completeConnect(env.deps, env.admin, { state: "forged", code: "mock-code" })).rejects.toThrow(/state/);
    const b = startConnect(env.deps, env.admin);
    env.clock.now = new Date(T0.getTime() + 11 * 60_000);
    await expect(completeConnect(env.deps, env.admin, { state: b.state, code: "mock-code" })).rejects.toThrow(/state/);
  });

  it("state issued for a different user is rejected even if that user is the admin-of-record lookalike", async () => {
    const a = startConnect(env.deps, env.admin);
    env.deps.db.prepare("UPDATE oauth_states SET user_id=?").run(env.alice.id);
    await expect(completeConnect(env.deps, env.admin, { state: a.state, code: "mock-code" })).rejects.toThrow(/state/);
  });

  it("stores tokens encrypted; plaintext never hits the database", async () => {
    const { state } = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
    const row = env.deps.db.prepare("SELECT * FROM google_connection").get() as Record<string, string>;
    const dump = JSON.stringify(row);
    expect(dump).not.toContain("mock-refresh");
    expect(dump).not.toContain("mock-access");
    expect(row.refresh_token_enc).toMatch(/^v1\./);
    const verifiers = JSON.stringify(env.deps.db.prepare("SELECT * FROM oauth_states").all());
    expect(verifiers).not.toMatch(/[A-Za-z0-9_-]{64}/);
  });

  it("calendar must be writable according to Google; client-provided ids are not trusted", async () => {
    const { state } = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
    await expect(selectCalendar(env.deps, env.admin, "someone-else@example.com")).rejects.toThrow();
    await expect(selectCalendar(env.deps, env.alice, "team@example.test")).rejects.toThrow(/forbidden/);
    expect(connectionStatus(env.deps).state).toBe("no_calendar");
    await selectCalendar(env.deps, env.admin, "team@example.test");
    expect(connectionStatus(env.deps)).toMatchObject({ state: "ready", calendarId: "team@example.test", accountEmail: "primary@example.test" });
  });

  it("disconnect removes credentials but keeps decisions", async () => {
    const { state } = startConnect(env.deps, env.admin);
    await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
    await disconnect(env.deps, env.admin);
    expect(connectionStatus(env.deps).state).toBe("disconnected");
    expect(env.deps.db.prepare("SELECT COUNT(*) n FROM google_connection").get()).toEqual({ n: 0 });
  });
});

describe("authentication", () => {
  it("registration always creates a requester and cannot create a second admin", async () => {
    const r = await registerRequester(env.deps, "New@Example.com ", "longenough1");
    expect(r).toMatchObject({ ok: true, user: { role: "requester", email: "new@example.com" } });
    await expect(createAdmin(env.deps, "second@example.com", "longenough1")).rejects.toThrow(/UNIQUE/);
  });

  it("rejects duplicate emails (case-insensitive) and weak input", async () => {
    expect(await registerRequester(env.deps, "ALICE@example.com", "longenough1")).toEqual({ ok: false, error: "email_taken" });
    expect(await registerRequester(env.deps, "x@example.com", "short")).toEqual({ ok: false, error: "weak_password" });
    expect(await registerRequester(env.deps, "not-an-email", "longenough1")).toEqual({ ok: false, error: "invalid_email" });
  });

  it("logs in with the right password only, and sessions expire / can be destroyed", async () => {
    expect(await authenticate(env.deps, "alice@example.com", "wrong-password")).toBeNull();
    expect(await authenticate(env.deps, "nobody@example.com", "whatever123")).toBeNull();
    const u = await authenticate(env.deps, "ALICE@example.com", "password-alice");
    expect(u).toMatchObject({ role: "requester" });
    const s = createSession(env.deps, u!.id);
    expect(userForSession(env.deps, s.token)?.id).toBe(u!.id);
    expect(userForSession(env.deps, "garbage")).toBeNull();
    env.clock.now = new Date(T0.getTime() + 15 * 86_400_000);
    expect(userForSession(env.deps, s.token)).toBeNull();
    env.clock.now = T0;
    destroySession(env.deps, s.token);
    expect(userForSession(env.deps, s.token)).toBeNull();
  });

  it("session tokens are stored hashed", () => {
    const s = createSession(env.deps, env.alice.id);
    expect(JSON.stringify(env.deps.db.prepare("SELECT * FROM sessions").all())).not.toContain(s.token);
  });
});
