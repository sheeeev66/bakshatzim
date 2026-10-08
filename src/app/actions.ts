"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { accessToken, deleteEvent, eventId, insertEvent } from "@/lib/google";
import { env } from "@/lib/env";
import {
  countByStatus,
  countFromIpSince,
  createRequest,
  getRequest,
  markEventAdded,
  removeRequests,
  transition,
  type Req,
} from "@/lib/requests";
import { endSession, getOwner } from "@/lib/session";
import { parseRequest } from "@/lib/validate";

const MAX_PER_IP_PER_HOUR = 5;
const MAX_PENDING = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FormState = {
  status: "idle" | "ok" | "error";
  message?: string;
  values?: { name: string; date: string; reason: string };
};

async function clientIpHash(): Promise<string | null> {
  const list = await headers();
  const ip = (list.get("x-forwarded-for")?.split(",")[0] ?? list.get("x-real-ip") ?? "").trim();
  if (!ip) return null;
  // The service-role key doubles as a pepper, so stored hashes cannot be brute-forced offline.
  return createHash("sha256").update(`${ip}|${env("SUPABASE_SERVICE_ROLE_KEY")}`).digest("hex");
}

export async function submitRequest(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = (key: string) => (typeof form.get(key) === "string" ? (form.get(key) as string) : "");
  const values = { name: raw("name"), date: raw("date"), reason: raw("reason") };

  // Honeypot: real people never see or fill this field. Pretend success so bots learn nothing.
  if (raw("website")) return { status: "ok" };

  const parsed = parseRequest(form);
  if ("error" in parsed) return { status: "error", message: parsed.error, values };

  const ipHash = await clientIpHash();
  if (ipHash) {
    const since = new Date(Date.now() - 3_600_000).toISOString();
    if ((await countFromIpSince(ipHash, since)) >= MAX_PER_IP_PER_HOUR) {
      return { status: "error", message: "נשלחו יותר מדי בקשות. נסו שוב מאוחר יותר.", values };
    }
  }
  if ((await countByStatus()).pending >= MAX_PENDING) {
    return { status: "error", message: "המערכת עמוסה כרגע. נסו שוב מאוחר יותר.", values };
  }

  await createRequest(parsed.value, ipHash);
  return { status: "ok" };
}

// ---- Owner actions. Each one re-checks the session itself: never trust the page that rendered the form.

async function requireOwner() {
  const owner = await getOwner();
  if (!owner) redirect("/admin");
  return owner;
}

/** Redirect back to the admin view the form came from, with a notice code. */
function backTo(form: FormData, notice: string): never {
  const raw = form.get("back");
  const base = typeof raw === "string" && /^\/admin(\?|$)/.test(raw) ? raw : "/admin";
  const url = new URL(base, "http://local");
  url.searchParams.set("n", notice);
  redirect(url.pathname + url.search);
}

function idOf(form: FormData): string | null {
  const id = form.get("id");
  return typeof id === "string" && UUID.test(id) ? id : null;
}

async function addToCalendar(refreshToken: string, request: Req) {
  const token = await accessToken(refreshToken);
  await insertEvent(token, { id: eventId(request.id), name: request.name, date: request.date, reason: request.reason }); // Pass the reason so it is saved as the event description.
  await markEventAdded(request.id);
}

export async function decide(form: FormData) {
  const owner = await requireOwner();
  const id = idOf(form);
  const decision = form.get("decision");
  if (!id || (decision !== "accept" && decision !== "decline")) backTo(form, "stale");

  if (decision === "decline") {
    backTo(form, (await transition(id, ["pending"], "declined")) ? "declined" : "stale");
  }

  const accepted = await transition(id, ["pending"], "accepted");
  if (!accepted) backTo(form, "stale");
  let added = true;
  try {
    await addToCalendar(owner.refreshToken, accepted);
  } catch (error) {
    console.error("Calendar insert failed", error);
    added = false;
  }
  backTo(form, added ? "accepted" : "accepted_no_event");
}

export async function addEvent(form: FormData) {
  const owner = await requireOwner();
  const id = idOf(form);
  const request = id ? await getRequest(id) : null;
  if (!request || request.status !== "accepted") backTo(form, "stale");

  let added = true;
  try {
    await addToCalendar(owner.refreshToken, request);
  } catch (error) {
    console.error("Calendar insert failed", error);
    added = false;
  }
  backTo(form, added ? "event_added" : "event_failed");
}

export async function undo(form: FormData) {
  const owner = await requireOwner();
  const id = idOf(form);
  const request = id ? await getRequest(id) : null;
  if (!request || request.status === "pending") backTo(form, "stale");

  if (request.status === "accepted") {
    // Remove the calendar event first. If that fails the request stays accepted, so the
    // calendar and the list never disagree. (Also runs when event_added is false, in case an
    // earlier insert succeeded but its bookkeeping failed; deleting a missing event is fine.)
    try {
      await deleteEvent(await accessToken(owner.refreshToken), eventId(request.id));
    } catch (error) {
      console.error("Calendar delete failed", error);
      backTo(form, "undo_failed");
    }
  }
  backTo(form, (await transition(request.id, [request.status], "pending")) ? "undone" : "stale");
}

export async function deleteMany(form: FormData) {
  await requireOwner();
  const ids = form.getAll("ids").filter((id): id is string => typeof id === "string" && UUID.test(id));
  if (ids.length === 0) backTo(form, "none_selected");
  await removeRequests(ids);
  backTo(form, "deleted");
}

export async function logout() {
  await endSession();
  redirect("/admin");
}
