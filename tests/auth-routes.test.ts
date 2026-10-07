import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeDb, useDatabase } from "./support/harness";

vi.mock("@/lib/google", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google")>()),
  exchangeCode: vi.fn(),
}));

const google = await import("@/lib/google");
const start = await import("@/app/api/auth/google/route");
const callback = await import("@/app/api/auth/callback/route");
const { SESSION_COOKIE, STATE_COOKIE } = await import("@/lib/session");
const exchangeCode = vi.mocked(google.exchangeCode);

const ORIGIN = "https://bakshatzim.example";
const owner = { refreshToken: "R", calendarGranted: true, email: "Owner@Example.com", emailVerified: true };

function cookieOf(response: Response, name: string) {
  return response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
}
function call(query: string, cookies: Record<string, string> = { [STATE_COOKIE]: "S" }) {
  return callback.GET(
    new NextRequest(`${ORIGIN}/api/auth/callback?${query}`, {
      headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") },
    }),
  );
}

describe("GET /api/auth/google", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "cid");
  });
  it("redirects to Google with a random state that is also stored in an httpOnly cookie", async () => {
    const response = start.GET(new NextRequest(`${ORIGIN}/api/auth/google`));
    const target = new URL(response.headers.get("location")!);
    expect(target.host).toBe("accounts.google.com");
    expect(target.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback`);
    const state = target.searchParams.get("state")!;
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    const cookie = cookieOf(response, STATE_COOKIE)!;
    expect(cookie).toContain(`${STATE_COOKIE}=${state}`);
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
  });
  it("uses a fresh state every time", () => {
    const state = () => new URL(start.GET(new NextRequest(`${ORIGIN}/api/auth/google`)).headers.get("location")!).searchParams.get("state");
    expect(state()).not.toBe(state());
  });
});

describeDb("GET /api/auth/callback", () => {
  const ctx = useDatabase();
  const sessions = async () => (await ctx.pool.query("select * from sessions")).rows;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("OWNER_EMAIL", "owner@example.com");
    exchangeCode.mockResolvedValue(owner);
  });

  it("signs the owner in (email compared case-insensitively) and sets a session cookie", async () => {
    const response = await call("code=C&state=S");
    expect(response.headers.get("location")).toBe(`${ORIGIN}/admin`);
    const cookie = cookieOf(response, SESSION_COOKIE)!;
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(await sessions()).toHaveLength(1);
    expect((await sessions())[0].refresh_token).toBe("R");
    expect(exchangeCode).toHaveBeenCalledWith(ORIGIN, "C");
    expect(cookieOf(response, STATE_COOKIE)).toMatch(/Max-Age=0|expires=/i); // state cookie is cleared
  });

  it("rejects a different Google account, and creates no session", async () => {
    exchangeCode.mockResolvedValue({ ...owner, email: "intruder@example.com" });
    const response = await call("code=C&state=S");
    expect(response.headers.get("location")).toBe(`${ORIGIN}/admin?n=not_owner`);
    expect(cookieOf(response, SESSION_COOKIE)).toBeUndefined();
    expect(await sessions()).toHaveLength(0);
  });
  it("rejects an unverified email even if it matches", async () => {
    exchangeCode.mockResolvedValue({ ...owner, emailVerified: false });
    expect((await call("code=C&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=not_owner`);
    expect(await sessions()).toHaveLength(0);
  });
  it("does not accept a prefix/suffix of the owner email", async () => {
    for (const email of ["owner@example.com.evil.io", "xowner@example.com", "owner@example.co"]) {
      exchangeCode.mockResolvedValue({ ...owner, email });
      expect((await call("code=C&state=S")).headers.get("location")).toContain("not_owner");
    }
  });
  it("rejects a missing or mismatched state (CSRF) without calling Google", async () => {
    for (const response of [await call("code=C&state=WRONG"), await call("code=C"), await call("code=C&state=S", {})]) {
      expect(response.headers.get("location")).toBe(`${ORIGIN}/admin?n=login_failed`);
    }
    expect(exchangeCode).not.toHaveBeenCalled();
    expect(await sessions()).toHaveLength(0);
  });
  it("handles the user cancelling consent", async () => {
    expect((await call("error=access_denied&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=login_denied`);
  });
  it("requires calendar permission (user may untick it) and a refresh token", async () => {
    exchangeCode.mockResolvedValue({ ...owner, calendarGranted: false });
    expect((await call("code=C&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=no_calendar`);
    exchangeCode.mockResolvedValue({ ...owner, refreshToken: null });
    expect((await call("code=C&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=login_failed`);
    expect(await sessions()).toHaveLength(0);
  });
  it("fails closed when Google errors out", async () => {
    exchangeCode.mockRejectedValue(new Error("network"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("code=C&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=login_failed`);
    expect(await sessions()).toHaveLength(0);
  });
  it("fails closed when OWNER_EMAIL is not configured", async () => {
    vi.stubEnv("OWNER_EMAIL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("code=C&state=S")).headers.get("location")).toBe(`${ORIGIN}/admin?n=login_failed`);
    expect(await sessions()).toHaveLength(0);
  });
});
