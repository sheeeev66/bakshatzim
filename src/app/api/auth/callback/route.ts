import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { exchangeCode } from "@/lib/google";
import { SESSION_COOKIE, STATE_COOKIE, createSession, sessionCookieOptions } from "@/lib/session";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const to = (notice?: string) => {
    const response = NextResponse.redirect(new URL(notice ? `/admin?n=${notice}` : "/admin", url.origin));
    response.cookies.delete({ name: STATE_COOKIE, path: "/api/auth" });
    return response;
  };

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = request.cookies.get(STATE_COOKIE)?.value;
  if (url.searchParams.get("error")) return to("login_denied");
  if (!code || !state || !expected || state !== expected) return to("login_failed");

  try {
    const google = await exchangeCode(url.origin, code);
    if (!google.email || !google.emailVerified || google.email.toLowerCase() !== env("OWNER_EMAIL").trim().toLowerCase()) {
      return to("not_owner");
    }
    if (!google.calendarGranted) return to("no_calendar");
    if (!google.refreshToken) return to("login_failed");

    const session = await createSession(google.refreshToken);
    const response = to();
    response.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expires));
    return response;
  } catch (error) {
    console.error("Google sign-in failed", error);
    return to("login_failed");
  }
}
