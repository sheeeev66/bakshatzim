import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GoogleError,
  accessToken,
  authUrl,
  conflictCounts,
  deleteEvent,
  eventId,
  exchangeCode,
  insertEvent,
} from "@/lib/google";

type Call = { url: string; method: string; body?: string; headers: Record<string, string> };
let calls: Call[];
let responses: Response[];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "cid");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  calls = [];
  responses = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url: String(url),
        method: init.method ?? "GET",
        body: init.body?.toString(),
        headers: (init.headers ?? {}) as Record<string, string>,
      });
      const next = responses.shift();
      if (!next) throw new Error(`unexpected fetch ${url}`);
      return next;
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

describe("authUrl", () => {
  it("asks for offline access, forced consent and only the needed scopes", () => {
    const url = new URL(authUrl("https://app.example", "STATE"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example/api/auth/callback");
    expect(url.searchParams.get("state")).toBe("STATE");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/calendar.events");
  });
});

describe("exchangeCode", () => {
  it("returns the email, refresh token and granted scope", async () => {
    responses.push(
      json(200, {
        refresh_token: "R",
        scope: "openid email https://www.googleapis.com/auth/calendar.events",
        id_token: idToken({ email: "o@x.com", email_verified: true }),
      }),
    );
    expect(await exchangeCode("https://app.example", "CODE")).toEqual({
      refreshToken: "R",
      calendarGranted: true,
      email: "o@x.com",
      emailVerified: true,
    });
    const body = new URLSearchParams(calls[0].body);
    expect(body.get("redirect_uri")).toBe("https://app.example/api/auth/callback");
    expect(body.get("client_secret")).toBe("secret");
  });
  it("reports a missing calendar scope when the user unticks it", async () => {
    responses.push(json(200, { refresh_token: "R", scope: "openid email", id_token: idToken({ email: "o@x.com", email_verified: true }) }));
    expect((await exchangeCode("https://a", "c")).calendarGranted).toBe(false);
  });
  it("does not trust an unverified email, and survives a garbage id_token", async () => {
    responses.push(json(200, { id_token: idToken({ email: "o@x.com", email_verified: false }) }));
    expect((await exchangeCode("https://a", "c")).emailVerified).toBe(false);
    responses.push(json(200, { id_token: "garbage" }));
    const result = await exchangeCode("https://a", "c");
    expect(result).toMatchObject({ email: null, emailVerified: false, refreshToken: null });
  });
  it("throws a GoogleError on a rejected code", async () => {
    responses.push(json(400, { error: "invalid_grant" }));
    await expect(exchangeCode("https://a", "bad")).rejects.toBeInstanceOf(GoogleError);
  });
});

describe("accessToken", () => {
  it("exchanges the refresh token", async () => {
    responses.push(json(200, { access_token: "A" }));
    expect(await accessToken("R")).toBe("A");
    expect(new URLSearchParams(calls[0].body).get("grant_type")).toBe("refresh_token");
  });
  it("throws when revoked", async () => {
    responses.push(json(400, { error: "invalid_grant" }));
    await expect(accessToken("R")).rejects.toThrow(/Token refresh failed \(400\)/);
  });
});

describe("eventId", () => {
  it("is deterministic and valid for Google (a-v, 0-9, 5-1024 chars)", () => {
    const id = eventId("123e4567-e89b-12d3-a456-426614174000");
    expect(id).toBe("bk123e4567e89b12d3a456426614174000");
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});

describe("insertEvent", () => {
  const event = { id: "bkabc", name: "דנה", date: "2026-12-31", reason: "סיבה" }; // Includes the reason saved as the description.

  it("creates an all-day event ending the next day, with the reason as its description", async () => {
    responses.push(json(200, {}));
    await insertEvent("TOK", event);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://www.googleapis.com/calendar/v3/calendars/primary/events" });
    expect(calls[0].headers.authorization).toBe("Bearer TOK");
    expect(JSON.parse(calls[0].body!)).toEqual({
      id: "bkabc",
      summary: "בקש״צ — דנה",
      description: "סיבה", // The reason must reach the calendar event.
      start: { date: "2026-12-31" },
      end: { date: "2027-01-01" },
    });
  });
  it("rewrites an existing live event so it gets the description (retry is idempotent)", async () => {
    responses.push(json(409, {}), json(200, { status: "confirmed" }), json(200, {}));
    await insertEvent("TOK", event);
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "PUT"]);
    expect(JSON.parse(calls[2].body!).description).toBe("סיבה");
  });
  it("restores an event that was deleted earlier, instead of silently doing nothing", async () => {
    responses.push(json(409, {}), json(200, { status: "cancelled" }), json(200, {}));
    await insertEvent("TOK", event);
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "PUT"]);
    expect(calls[2].url).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events/bkabc");
    expect(JSON.parse(calls[2].body!).status).toBe("confirmed");
  });
  it("fails loudly on other errors and when restore fails", async () => {
    responses.push(json(403, { error: "forbidden" }));
    await expect(insertEvent("TOK", event)).rejects.toMatchObject({ status: 403 });
    responses.push(json(409, {}), json(200, { status: "cancelled" }), json(500, {}));
    await expect(insertEvent("TOK", event)).rejects.toThrow(/restore failed/);
  });
});

describe("deleteEvent", () => {
  it("succeeds when deleted, already gone (404) or already cancelled (410)", async () => {
    for (const status of [204, 404, 410]) {
      responses.push(new Response(null, { status }));
      await expect(deleteEvent("T", "bkabc")).resolves.toBeUndefined();
    }
    expect(calls.every((c) => c.method === "DELETE")).toBe(true);
  });
  it("fails on server or auth errors", async () => {
    responses.push(json(401, {}));
    await expect(deleteEvent("T", "bkabc")).rejects.toBeInstanceOf(GoogleError);
    responses.push(json(500, {}));
    await expect(deleteEvent("T", "bkabc")).rejects.toBeInstanceOf(GoogleError);
  });
});

describe("conflictCounts", () => {
  it("makes no request when there are no dates", async () => {
    expect((await conflictCounts("T", [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
  it("counts all-day, timed and multi-day events, ignoring cancelled and our own", async () => {
    responses.push(
      json(200, {
        items: [
          { id: "a", start: { date: "2026-07-10" }, end: { date: "2026-07-11" } }, // all-day on 10th
          { id: "b", start: { dateTime: "2026-07-10T09:00:00+03:00" }, end: { dateTime: "2026-07-10T10:00:00+03:00" } },
          { id: "c", start: { date: "2026-07-09" }, end: { date: "2026-07-12" } }, // spans 9,10,11
          { id: "d", status: "cancelled", start: { date: "2026-07-10" }, end: { date: "2026-07-11" } },
          { id: "bk123e4567e89b12d3a456426614174000", start: { date: "2026-07-10" }, end: { date: "2026-07-11" } },
          { id: "e", start: { date: "2026-07-20" }, end: { date: "2026-07-21" } }, // not asked about
        ],
      }),
    );
    const counts = await conflictCounts("T", ["2026-07-10", "2026-07-11", "2026-07-15"]);
    expect(Object.fromEntries(counts)).toEqual({ "2026-07-10": 3, "2026-07-11": 1 });
  });
  it("asks for a window padded around the dates and expands recurring events", async () => {
    responses.push(json(200, { items: [] }));
    await conflictCounts("T", ["2026-07-15", "2026-07-10"]);
    const url = new URL(calls[0].url);
    expect(url.searchParams.get("singleEvents")).toBe("true");
    expect(url.searchParams.get("timeMin")).toBe("2026-07-09T00:00:00Z");
    expect(url.searchParams.get("timeMax")).toBe("2026-07-17T00:00:00Z");
  });
  it("follows pagination", async () => {
    responses.push(
      json(200, { items: [{ id: "a", start: { date: "2026-07-10" }, end: { date: "2026-07-11" } }], nextPageToken: "P2" }),
      json(200, { items: [{ id: "b", start: { date: "2026-07-10" }, end: { date: "2026-07-11" } }] }),
    );
    expect((await conflictCounts("T", ["2026-07-10"])).get("2026-07-10")).toBe(2);
    expect(new URL(calls[1].url).searchParams.get("pageToken")).toBe("P2");
  });
  it("gives up loudly instead of undercounting a huge calendar", async () => {
    for (let i = 0; i < 4; i++) responses.push(json(200, { items: [], nextPageToken: "more" }));
    await expect(conflictCounts("T", ["2026-07-10"])).rejects.toThrow(/too many events/);
  });
  it("throws on API errors", async () => {
    responses.push(json(401, {}));
    await expect(conflictCounts("T", ["2026-07-10"])).rejects.toBeInstanceOf(GoogleError);
  });
});
