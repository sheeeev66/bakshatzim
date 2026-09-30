import { GOOGLE_SCOPES, googleRedirectUri } from "../config";
import {
  GoogleError,
  type AllDayEventInput,
  type CalendarEvent,
  type CalendarInfo,
  type GoogleApi,
  type TokenSet,
} from "./types";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CAL = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 10_000;

function creds() {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new GoogleError("invalid", "Google OAuth client is not configured");
  return { id, secret };
}

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch {
    // Timeout or network failure: the outcome at Google is unknown. Callers reconcile before retrying.
    throw new GoogleError("transient", "network error or timeout");
  }
}

function classify(status: number, reason?: string): GoogleError {
  // Never include response bodies (may echo tokens or event content) in messages.
  if (status === 401) return new GoogleError("auth", "unauthorized");
  if (status === 404) return new GoogleError("not_found", "not found");
  if (status === 429 || (status === 403 && /rateLimit|quota/i.test(reason ?? "")))
    return new GoogleError("rate_limited", "rate limited");
  if (status === 403) return new GoogleError("forbidden", "forbidden");
  if (status >= 500) return new GoogleError("transient", `google ${status}`);
  return new GoogleError("invalid", `google ${status}`);
}

async function reasonOf(res: Response): Promise<string | undefined> {
  try {
    const j = (await res.json()) as { error?: { errors?: { reason?: string }[] } };
    return j.error?.errors?.[0]?.reason;
  } catch {
    return undefined;
  }
}

async function tokenRequest(body: Record<string, string>): Promise<TokenSet & { raw?: never }> {
  const { id, secret } = creds();
  const res = await call(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...body }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    if (json.error === "invalid_grant") throw new GoogleError("auth", "invalid_grant");
    throw res.status >= 500 ? new GoogleError("transient", "token endpoint error") : new GoogleError("invalid", json.error ?? "token error");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresInSec: json.expires_in ?? 3600,
    scope: json.scope ?? "",
  };
}

function eventBody(ev: AllDayEventInput) {
  return {
    id: ev.id,
    status: "confirmed",
    summary: ev.summary,
    description: ev.description,
    start: { date: ev.date },
    end: { date: ev.endDateExclusive },
    extendedProperties: { private: { bakshatzimRequestId: ev.requestId } },
  };
}

export const realGoogle: GoogleApi = {
  isMock: false,

  buildAuthUrl({ state, codeChallenge }) {
    const q = new URLSearchParams({
      client_id: creds().id,
      redirect_uri: googleRedirectUri(),
      response_type: "code",
      scope: GOOGLE_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent", // guarantees a refresh token on reconnect
      include_granted_scopes: "false",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
    return `${AUTH_URL}?${q}`;
  },

  exchangeCode(code, codeVerifier) {
    return tokenRequest({
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: googleRedirectUri(),
    });
  },

  refreshAccessToken(refreshToken) {
    return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  },

  async revoke(token) {
    // Best effort; caller ignores failures.
    await call(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
  },

  async listWritableCalendars(accessToken) {
    const out: CalendarInfo[] = [];
    let pageToken: string | undefined;
    do {
      const q = new URLSearchParams({ minAccessRole: "writer", maxResults: "250", showHidden: "false" });
      if (pageToken) q.set("pageToken", pageToken);
      const res = await call(`${CAL}/users/me/calendarList?${q}`, { headers: { authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw classify(res.status, await reasonOf(res));
      const j = (await res.json()) as {
        nextPageToken?: string;
        items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean; accessRole: string }[];
      };
      for (const c of j.items ?? []) {
        if (c.accessRole !== "owner" && c.accessRole !== "writer") continue;
        out.push({ id: c.id, summary: c.summaryOverride || c.summary || c.id, primary: !!c.primary, accessRole: c.accessRole });
      }
      pageToken = j.nextPageToken;
    } while (pageToken);
    return out;
  },

  async getEvent(accessToken, calendarId, eventId) {
    const res = await call(`${CAL}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw classify(res.status, await reasonOf(res));
    const j = (await res.json()) as { id: string; status: CalendarEvent["status"]; start?: { date?: string }; end?: { date?: string } };
    return { id: j.id, status: j.status, start: j.start?.date, end: j.end?.date };
  },

  async insertEvent(accessToken, calendarId, ev) {
    const res = await call(`${CAL}/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(eventBody(ev)),
    });
    if (res.status === 409) return "exists";
    if (!res.ok) throw classify(res.status, await reasonOf(res));
    return "created";
  },

  async restoreEvent(accessToken, calendarId, ev) {
    const res = await call(
      `${CAL}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(ev.id)}`,
      {
        method: "PUT",
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify(eventBody(ev)),
      },
    );
    if (!res.ok) throw classify(res.status, await reasonOf(res));
  },
};
