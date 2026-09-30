import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAdmin, registerRequester, type User } from "../src/lib/auth";
import { completeConnect, selectCalendar, startConnect } from "../src/lib/connection";
import type { Deps } from "../src/lib/deps";
import { migrate, openDb } from "../src/lib/db";
import { MockGoogle } from "../src/lib/google/mock";

export interface Env {
  deps: Deps;
  google: MockGoogle;
  clock: { now: Date };
  admin: User;
  alice: User;
  bob: User;
  file: string;
}

export const T0 = new Date("2026-09-30T10:00:00Z");

export async function makeEnv(opts: { connect?: boolean; file?: string } = {}): Promise<Env> {
  const file = opts.file ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bk-")), "t.db");
  const db = openDb(file);
  migrate(db);
  const clock = { now: new Date(T0) };
  const google = new MockGoogle();
  const deps: Deps = { db, google, now: () => clock.now };
  const admin = await createAdmin(deps, "admin@example.com", "password-admin");
  const a = await registerRequester(deps, "alice@example.com", "password-alice");
  const b = await registerRequester(deps, "bob@example.com", "password-bob");
  if (!a.ok || !b.ok) throw new Error("setup");
  const env = { deps, google, clock, admin, alice: a.user, bob: b.user, file };
  if (opts.connect !== false) await connectCalendar(env);
  return env;
}

export async function connectCalendar(env: Env, calendarId = "team@example.test") {
  const { state } = startConnect(env.deps, env.admin);
  await completeConnect(env.deps, env.admin, { state, code: "mock-code" });
  await selectCalendar(env.deps, env.admin, calendarId);
}

let n = 0;
export const key = () => `key-${String(++n).padStart(6, "0")}-abcdefghij`;
