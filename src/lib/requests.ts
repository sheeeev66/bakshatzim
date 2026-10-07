import "server-only";
import { db, must } from "./db";
import type { RequestInput } from "./validate";

export const STATUSES = ["pending", "accepted", "declined"] as const;
export type Status = (typeof STATUSES)[number];

export type Req = {
  id: string;
  name: string;
  date: string;
  reason: string;
  status: Status;
  event_added: boolean;
  created_at: string;
};

export const LIST_LIMIT = 1000;
const COLUMNS = "id, name, date, reason, status, event_added, created_at";

export async function createRequest(input: RequestInput, ipHash: string | null) {
  must(await db().from("requests").insert({ ...input, ip_hash: ipHash }));
}

export async function countFromIpSince(ipHash: string, sinceIso: string): Promise<number> {
  const { count, error } = await db()
    .from("requests")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .gte("created_at", sinceIso);
  if (error) throw new Error(`Database error: ${error.message}`);
  return count ?? 0;
}

export async function countByStatus(): Promise<Record<Status, number>> {
  const counts = await Promise.all(
    STATUSES.map(async (status) => {
      const { count, error } = await db()
        .from("requests")
        .select("id", { count: "exact", head: true })
        .eq("status", status);
      if (error) throw new Error(`Database error: ${error.message}`);
      return count ?? 0;
    }),
  );
  return { pending: counts[0], accepted: counts[1], declined: counts[2] };
}

/** Escape LIKE wildcards so a search for "100%" or "a_b" matches literally. */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, "\\$&")}%`;
}

export async function listRequests(status: Status, search: string): Promise<Req[]> {
  let query = db().from("requests").select(COLUMNS).eq("status", status);
  if (search) query = query.ilike("name", likePattern(search));
  const rows = must(
    await query
      .order("date", { ascending: status === "pending" })
      .order("created_at", { ascending: true })
      .limit(LIST_LIMIT),
  );
  return rows as unknown as Req[];
}

export async function getRequest(id: string): Promise<Req | null> {
  const row = must(await db().from("requests").select(COLUMNS).eq("id", id).maybeSingle());
  return row as unknown as Req | null;
}

export async function acceptedDates(dates: string[]): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const rows = must(
    await db().from("requests").select("date").eq("status", "accepted").in("date", dates),
  );
  return new Set((rows as unknown as { date: string }[]).map((r) => r.date));
}

/**
 * Moves a request to `to`, but only if it is currently in one of `from`
 * (so double clicks and stale pages cannot apply a decision twice).
 * Returns the updated row, or null if it was not in an allowed state.
 */
export async function transition(id: string, from: Status[], to: Status): Promise<Req | null> {
  const rows = must(
    await db()
      .from("requests")
      .update({ status: to, event_added: false })
      .eq("id", id)
      .in("status", from)
      .select(COLUMNS),
  );
  return ((rows as unknown as Req[])[0] ?? null) as Req | null;
}

export async function markEventAdded(id: string) {
  must(await db().from("requests").update({ event_added: true }).eq("id", id).eq("status", "accepted"));
}

export async function removeRequests(ids: string[]): Promise<number> {
  const rows = must(await db().from("requests").delete().in("id", ids).select("id"));
  return (rows as unknown as unknown[]).length;
}
