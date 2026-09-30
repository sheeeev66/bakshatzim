import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSession, destroySession, userForSession, type User } from "./auth";
import { getDeps } from "./deps";
import { isProduction } from "./config";

const COOKIE = "bk_session";

export const currentUser = cache(async (): Promise<User | null> => {
  const store = await cookies();
  return userForSession(getDeps(), store.get(COOKIE)?.value);
});

export async function startSession(userId: string): Promise<void> {
  const { token, expires } = createSession(getDeps(), userId);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    path: "/",
    expires,
  });
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  destroySession(getDeps(), store.get(COOKIE)?.value);
  store.delete(COOKIE);
}

/** Server-side gates. Every page and action calls one of these; nothing relies on hidden UI. */
export async function requireUser(): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}
export async function requireAdminUser(): Promise<User> {
  const u = await requireUser();
  if (u.role !== "admin") redirect("/my");
  return u;
}
export async function requireRequesterUser(): Promise<User> {
  const u = await requireUser();
  if (u.role !== "requester") redirect("/admin");
  return u;
}

export async function clientKey(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "local").trim();
}
