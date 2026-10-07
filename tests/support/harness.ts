import { afterAll, beforeAll, beforeEach, describe } from "vitest";
// @ts-expect-error plain ESM helper without types
import { startShim } from "./rest-shim.mjs";

export const DATABASE_URL = process.env.TEST_DATABASE_URL;
if (DATABASE_URL && /supabase\.(co|com)/.test(DATABASE_URL)) {
  throw new Error("TEST_DATABASE_URL points at Supabase. Tests truncate tables: use a throwaway local Postgres.");
}

/** describe() that runs only when TEST_DATABASE_URL points at a Postgres loaded with supabase/schema.sql. */
export const describeDb = DATABASE_URL ? describe : describe.skip;

type Shim = { pool: { query: (sql: string, values?: unknown[]) => Promise<{ rows: any[] }> }; port: number; close: () => Promise<void> };

/** Starts the PostgREST stand-in, points the app's Supabase client at it, and empties the tables before each test. */
export function useDatabase() {
  const ctx = {} as { pool: Shim["pool"] };
  let shim: Shim;
  beforeAll(async () => {
    shim = await startShim({ databaseUrl: DATABASE_URL, port: 0 });
    ctx.pool = shim.pool;
    process.env.SUPABASE_URL = `http://127.0.0.1:${shim.port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  });
  beforeEach(async () => {
    await shim.pool.query("truncate requests, sessions");
  });
  afterAll(async () => {
    await shim.close();
  });
  return ctx;
}
