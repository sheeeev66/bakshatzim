import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { db, must } from "./db";

export const SESSION_COOKIE = "bk_session";
export const STATE_COOKIE = "bk_oauth_state";
const SESSION_DAYS = 14;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  };
}

export async function createSession(refreshToken: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  must(await db().from("sessions").delete().lt("expires_at", new Date().toISOString()));
  must(
    await db()
      .from("sessions")
      .insert({ token_hash: hash(token), refresh_token: refreshToken, expires_at: expires.toISOString() }),
  );
  return { token, expires };
}

/** The signed-in owner (with the Google refresh token for this login), or null. */
export async function getOwner(): Promise<{ refreshToken: string } | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = must(
    await db()
      .from("sessions")
      .select("refresh_token")
      .eq("token_hash", hash(token))
      .gt("expires_at", new Date().toISOString())
      .maybeSingle(),
  ) as { refresh_token: string } | null;
  return row ? { refreshToken: row.refresh_token } : null;
}

export async function endSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) must(await db().from("sessions").delete().eq("token_hash", hash(token)));
  store.delete(SESSION_COOKIE);
}
