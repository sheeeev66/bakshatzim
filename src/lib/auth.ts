import { hashPassword, randomToken, sha256, verifyPassword } from "./crypto";
import { newId } from "./db";
import type { Actor, Deps } from "./deps";

export const SESSION_DAYS = 14;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export interface User extends Actor {
  email: string;
}

export function normalizeEmail(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

export type AuthError = "invalid_email" | "weak_password" | "email_taken" | "bad_credentials";

export function validateCredentials(email: string, password: string): AuthError | null {
  if (!EMAIL_RE.test(email) || email.length > 254) return "invalid_email";
  if (password.length < 8 || password.length > 128) return "weak_password";
  return null;
}

/** Self-registration can only ever create requesters. */
export async function registerRequester(deps: Deps, emailRaw: unknown, password: string): Promise<{ ok: true; user: User } | { ok: false; error: AuthError }> {
  const email = normalizeEmail(emailRaw);
  const bad = validateCredentials(email, password);
  if (bad) return { ok: false, error: bad };
  const id = newId();
  try {
    deps.db
      .prepare("INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, 'requester', ?)")
      .run(id, email, await hashPassword(password), deps.now().toISOString());
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") return { ok: false, error: "email_taken" };
    throw e;
  }
  return { ok: true, user: { id, email, role: "requester" } };
}

/** Used only by the server-side CLI (scripts/create-admin.ts). The DB allows at most one admin. */
export async function createAdmin(deps: Pick<Deps, "db" | "now">, emailRaw: string, password: string): Promise<User> {
  const email = normalizeEmail(emailRaw);
  const bad = validateCredentials(email, password);
  if (bad) throw new Error(bad);
  const id = newId();
  deps.db
    .prepare("INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)")
    .run(id, email, await hashPassword(password), deps.now().toISOString());
  return { id, email, role: "admin" };
}

// Verified against this when the account does not exist, so timing doesn't reveal which emails are registered.
let dummyHash: Promise<string> | undefined;

export async function authenticate(deps: Deps, emailRaw: unknown, password: string): Promise<User | null> {
  const email = normalizeEmail(emailRaw);
  const row = deps.db.prepare("SELECT id, email, password_hash, role FROM users WHERE email = ?").get(email) as
    | { id: string; email: string; password_hash: string; role: User["role"] }
    | undefined;
  if (!row) {
    await verifyPassword(password, await (dummyHash ??= hashPassword("dummy-password")));
    return null;
  }
  return (await verifyPassword(password, row.password_hash)) ? { id: row.id, email: row.email, role: row.role } : null;
}

export function createSession(deps: Deps, userId: string): { token: string; expires: Date } {
  const token = randomToken(32);
  const expires = new Date(deps.now().getTime() + SESSION_DAYS * 86_400_000);
  deps.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(deps.now().toISOString());
  deps.db
    .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(sha256(token), userId, expires.toISOString(), deps.now().toISOString());
  return { token, expires };
}

export function userForSession(deps: Deps, token: string | undefined): User | null {
  if (!token) return null;
  const row = deps.db
    .prepare(
      `SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(sha256(token), deps.now().toISOString()) as User | undefined;
  return row ?? null;
}

export function destroySession(deps: Deps, token: string | undefined): void {
  if (token) deps.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}
