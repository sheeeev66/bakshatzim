import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

// Untyped on purpose: the schema is two small tables, fully described by src/lib/requests.ts.
let client: SupabaseClient<any> | undefined;

/** Server-side client using the service-role key. Never import this from client components. */
export function db() {
  client ??= createClient<any>(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

export function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Database error: ${result.error.message}`);
  return result.data;
}
