import "server-only";
import { addDays } from "./dates";
import { env } from "./env";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const OWN_EVENT_ID = /^bk[0-9a-f]{32}$/;
const MAX_PAGES = 4;

export class GoogleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function fail(res: Response, what: string): Promise<never> {
  throw new GoogleError(`${what} failed (${res.status}): ${(await res.text()).slice(0, 300)}`, res.status);
}

const redirectUri = (origin: string) => `${origin}/api/auth/callback`;

export function authUrl(origin: string, state: string): string {
  const params = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: `openid email ${CALENDAR_SCOPE}`,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function tokenRequest(body: Record<string, string>, what: string) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      ...body,
    }),
  });
  if (!res.ok) await fail(res, what);
  return (await res.json()) as Record<string, unknown>;
}

function idTokenClaims(idToken: unknown): { email?: string; email_verified?: unknown } {
  if (typeof idToken !== "string") return {};
  try {
    // Received directly from Google's token endpoint over TLS, so no signature check is needed.
    return JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

export async function exchangeCode(origin: string, code: string) {
  const json = await tokenRequest(
    { code, grant_type: "authorization_code", redirect_uri: redirectUri(origin) },
    "Code exchange",
  );
  const claims = idTokenClaims(json.id_token);
  return {
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    calendarGranted: String(json.scope ?? "").split(" ").includes(CALENDAR_SCOPE),
    email: typeof claims.email === "string" ? claims.email : null,
    emailVerified: claims.email_verified === true || claims.email_verified === "true",
  };
}

export async function accessToken(refreshToken: string): Promise<string> {
  const json = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" }, "Token refresh");
  if (typeof json.access_token !== "string") throw new GoogleError("Token refresh returned no token", 500);
  return json.access_token;
}

/** Deterministic id: retrying the same request can never create a second event. */
export const eventId = (requestId: string) => `bk${requestId.replaceAll("-", "")}`;

const authHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

export async function insertEvent(token: string, event: { id: string; name: string; date: string; reason: string }) {
  const body = {
    id: event.id,
    summary: `בקש״צ — ${event.name}`,
    description: event.reason, // The request's reason becomes the calendar event description.
    start: { date: event.date },
    end: { date: addDays(event.date, 1) },
  };
  const res = await fetch(EVENTS_URL, { method: "POST", headers: authHeaders(token), body: JSON.stringify(body) });
  if (res.ok) return;
  if (res.status !== 409) await fail(res, "Event insert");

  // The id is already taken: either the event exists (done) or it was deleted earlier
  // and Google keeps the id reserved, in which case it must be restored, not re-created.
  const existing = await fetch(`${EVENTS_URL}/${event.id}`, { headers: authHeaders(token) });
  if (!existing.ok) await fail(existing, "Event lookup");
  // Always rewrite the event (restoring it if cancelled) so events created earlier without a description get one.
  const restored = await fetch(`${EVENTS_URL}/${event.id}`, {
    method: "PUT",
    headers: authHeaders(token),
    body: JSON.stringify({ ...body, status: "confirmed" }),
  });
  if (!restored.ok) await fail(restored, "Event restore");
}

export async function deleteEvent(token: string, id: string) {
  const res = await fetch(`${EVENTS_URL}/${id}`, { method: "DELETE", headers: authHeaders(token) });
  if (res.ok || res.status === 404 || res.status === 410) return;
  await fail(res, "Event delete");
}

type EventTime = { date?: string; dateTime?: string };
type CalendarEvent = { id?: string; status?: string; start?: EventTime; end?: EventTime };

/** Every date (YYYY-MM-DD) an event touches. All-day ends are exclusive; timed ends are inclusive. */
function eventDates(event: CalendarEvent): string[] {
  const allDay = Boolean(event.start?.date);
  const first = event.start?.date ?? event.start?.dateTime?.slice(0, 10);
  const last = allDay ? event.end?.date && addDays(event.end.date, -1) : event.end?.dateTime?.slice(0, 10);
  if (!first) return [];
  const dates = [first];
  for (let d = first, i = 0; last && d < last && i < 366; i++) dates.push((d = addDays(d, 1)));
  return dates;
}

/** How many existing calendar events (other than ones this app created) fall on each given date. */
export async function conflictCounts(token: string, dates: string[]): Promise<Map<string, number>> {
  const wanted = new Set(dates);
  const sorted = [...wanted].sort();
  const counts = new Map<string, number>();
  if (sorted.length === 0) return counts;

  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({
      singleEvents: "true",
      maxResults: "2500",
      // padded by a day each side so time-zone offsets cannot hide an event
      timeMin: `${addDays(sorted[0], -1)}T00:00:00Z`,
      timeMax: `${addDays(sorted[sorted.length - 1], 2)}T00:00:00Z`,
      fields: "nextPageToken,items(id,status,start,end)",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`${EVENTS_URL}?${params}`, { headers: authHeaders(token) });
    if (!res.ok) await fail(res, "Event list");
    const json = (await res.json()) as { items?: CalendarEvent[]; nextPageToken?: string };
    for (const event of json.items ?? []) {
      if (event.status === "cancelled" || (event.id && OWN_EVENT_ID.test(event.id))) continue;
      for (const date of eventDates(event)) {
        if (wanted.has(date)) counts.set(date, (counts.get(date) ?? 0) + 1);
      }
    }
    if (!json.nextPageToken) return counts;
    pageToken = json.nextPageToken;
  }
  throw new GoogleError("Calendar has too many events to check", 413);
}
