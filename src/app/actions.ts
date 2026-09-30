"use server";
import { redirect } from "next/navigation";
import { authenticate, registerRequester } from "@/lib/auth";
import { disconnect, selectCalendar, startConnect } from "@/lib/connection";
import { AppError, getDeps } from "@/lib/deps";
import { GoogleError } from "@/lib/google/types";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/ratelimit";
import { acceptRequest, declineRequest, submitRequest } from "@/lib/requests";
import { clientKey, endSession, requireAdminUser, requireRequesterUser, startSession } from "@/lib/session";
import { processSync, retrySync } from "@/lib/sync";
import type { FieldErrors } from "@/lib/validation";

const str = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : "");

// ---------- auth ----------
export interface AuthState {
  error?: string;
}

export async function loginAction(_: AuthState, fd: FormData): Promise<AuthState> {
  const email = str(fd, "email");
  const ip = await clientKey();
  // The per-account bucket does not depend on any client-supplied header, so guessing is capped even when the IP is unknown.
  if (!rateLimit(`login-acct:${email.trim().toLowerCase().slice(0, 254)}`, 10, 15 * 60_000)) return { error: "rate_limited" };
  if (ip && !rateLimit(`login-ip:${ip}`, 40, 15 * 60_000)) return { error: "rate_limited" };
  const user = await authenticate(getDeps(), email, str(fd, "password"));
  if (!user) return { error: "bad_credentials" };
  await startSession(user.id);
  redirect(user.role === "admin" ? "/admin" : "/new");
}

export async function registerAction(_: AuthState, fd: FormData): Promise<AuthState> {
  if (!rateLimit(`register:${(await clientKey()) ?? "all"}`, 20, 60 * 60_000)) return { error: "rate_limited" };
  const res = await registerRequester(getDeps(), str(fd, "email"), str(fd, "password"));
  if (!res.ok) return { error: res.error };
  await startSession(res.user.id);
  redirect("/new");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

// ---------- submission ----------
export interface SubmitState {
  status: "idle" | "success" | "error";
  errors?: FieldErrors;
  message?: string;
  values?: { name: string; date: string; reason: string };
}

export async function submitRequestAction(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const user = await requireRequesterUser();
  const values = { name: str(fd, "name"), date: str(fd, "date"), reason: str(fd, "reason") };
  if (!rateLimit(`submit:${user.id}`, 20, 60 * 60_000)) return { status: "error", message: "rate_limited", values };
  try {
    const res = submitRequest(getDeps(), user, values, str(fd, "key"));
    if (!res.ok) return { status: "error", errors: res.errors, values };
    return { status: "success" };
  } catch (e) {
    if (e instanceof AppError) return { status: "error", message: e.code, values };
    throw e;
  }
}

// ---------- admin ----------
function fail(e: unknown, back: string): never {
  if (e instanceof AppError) redirect(`${back}?n=${e.code}`);
  if (e instanceof GoogleError) redirect(`${back}?n=google_error`);
  throw e;
}

async function adminGate(back: string) {
  const admin = await requireAdminUser();
  if (!rateLimit(`admin:${admin.id}`, 60, 60_000)) redirect(`${back}?n=rate_limited`);
  return admin;
}

export async function acceptAction(fd: FormData) {
  const id = str(fd, "id");
  const back = `/admin/requests/${encodeURIComponent(id)}`;
  const admin = await adminGate(back);
  const deps = getDeps();
  let note = "accepted_unsynced";
  try {
    acceptRequest(deps, admin, id);
    const outcome = await processSync(deps, id);
    note = outcome === "synced" ? "accepted_synced" : outcome === "busy" ? "accepted_busy" : "accepted_unsynced";
  } catch (e) {
    fail(e, back);
  }
  redirect(`${back}?n=${note}`);
}

export async function declineAction(fd: FormData) {
  const id = str(fd, "id");
  const back = `/admin/requests/${encodeURIComponent(id)}`;
  const admin = await adminGate(back);
  try {
    declineRequest(getDeps(), admin, id, str(fd, "explanation"));
  } catch (e) {
    fail(e, back);
  }
  redirect(`${back}?n=declined`);
}

export async function retrySyncAction(fd: FormData) {
  const id = str(fd, "id");
  const back = str(fd, "from") === "settings" ? "/admin/settings" : `/admin/requests/${encodeURIComponent(id)}`;
  const admin = await adminGate(back);
  let note = "retry_failed";
  try {
    const out = await retrySync(getDeps(), admin, id);
    note = out === "synced" || out === "noop" ? "retry_synced" : out === "busy" ? "retry_busy" : "retry_failed";
  } catch (e) {
    fail(e, back);
  }
  redirect(`${back}?n=${note}`);
}

export interface ConnectState {
  url?: string;
}

/** Returns the Google consent URL; the client performs a full-page navigation to it (it leaves the app). */
export async function connectGoogleAction(): Promise<ConnectState> {
  const admin = await adminGate("/admin/settings");
  const { url } = startConnect(getDeps(), admin);
  return { url };
}

export async function disconnectGoogleAction() {
  const admin = await adminGate("/admin/settings");
  await disconnect(getDeps(), admin);
  redirect("/admin/settings?n=disconnected");
}

export async function selectCalendarAction(fd: FormData) {
  const admin = await adminGate("/admin/settings");
  try {
    await selectCalendar(getDeps(), admin, str(fd, "calendarId"));
  } catch (e) {
    if (e instanceof AppError && e.code === "invalid") redirect("/admin/settings?n=calendar_invalid");
    log("calendar.select_failed");
    fail(e, "/admin/settings");
  }
  redirect("/admin/settings?n=calendar_selected");
}
