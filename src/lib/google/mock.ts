// DEVELOPMENT / TEST ONLY. Simulates Google in memory. Never used unless GOOGLE_MOCK=1 and NODE_ENV!=production.
import { appUrl } from "../config";
import {
  GoogleError,
  type AllDayEventInput,
  type CalendarEvent,
  type CalendarInfo,
  type GoogleApi,
  type TokenSet,
} from "./types";

export interface FaultPlan {
  /** Next N insertEvent calls: create the event on the "server", then fail as if the response was lost. */
  timeoutAfterCreate: number;
  failInsert: GoogleError[]; // errors to throw (without creating) on the next inserts
  revoked: boolean; // refresh + API calls report invalid_grant / 401
}

export class MockGoogle implements GoogleApi {
  readonly isMock = true;
  calendars: CalendarInfo[] = [
    { id: "primary@example.test", summary: "היומן שלי (הדגמה)", primary: true, accessRole: "owner" },
    { id: "team@example.test", summary: "יומן צוות (הדגמה)", primary: false, accessRole: "writer" },
  ];
  events = new Map<string, AllDayEventInput & { status: CalendarEvent["status"]; calendarId: string }>();
  insertCalls = 0;
  faults: FaultPlan = { timeoutAfterCreate: 0, failInsert: [], revoked: false };
  private tokenSeq = 0;

  buildAuthUrl({ state }: { state: string; codeChallenge: string }) {
    return `${appUrl()}/api/google/callback?code=mock-code&state=${encodeURIComponent(state)}`;
  }

  private tokens(withRefresh: boolean): TokenSet {
    this.tokenSeq++;
    return {
      accessToken: `mock-access-${this.tokenSeq}`,
      refreshToken: withRefresh ? "mock-refresh" : undefined,
      expiresInSec: 3600,
      scope: "mock",
    };
  }

  async exchangeCode(code: string) {
    if (code !== "mock-code") throw new GoogleError("invalid", "bad code");
    return this.tokens(true);
  }

  async refreshAccessToken(rt: string) {
    if (this.faults.revoked || rt !== "mock-refresh") throw new GoogleError("auth", "invalid_grant");
    return this.tokens(false);
  }

  async revoke() {}

  private guard() {
    if (this.faults.revoked) throw new GoogleError("auth", "unauthorized");
  }

  async listWritableCalendars() {
    this.guard();
    return this.calendars;
  }

  private key(cal: string, id: string) {
    return `${cal}\u0000${id}`;
  }

  async getEvent(_t: string, cal: string, id: string) {
    this.guard();
    const e = this.events.get(this.key(cal, id));
    return e ? { id, status: e.status, start: e.date, end: e.endDateExclusive } : null;
  }

  async insertEvent(_t: string, cal: string, ev: AllDayEventInput) {
    this.guard();
    this.insertCalls++;
    const fail = this.faults.failInsert.shift();
    if (fail) throw fail;
    if (this.events.has(this.key(cal, ev.id))) return "exists" as const;
    this.events.set(this.key(cal, ev.id), { ...ev, status: "confirmed", calendarId: cal });
    if (this.faults.timeoutAfterCreate > 0) {
      this.faults.timeoutAfterCreate--;
      throw new GoogleError("transient", "network error or timeout");
    }
    return "created" as const;
  }

  async restoreEvent(_t: string, cal: string, ev: AllDayEventInput) {
    this.guard();
    this.events.set(this.key(cal, ev.id), { ...ev, status: "confirmed", calendarId: cal });
  }

  /** Helpers for tests. */
  eventsOn(cal: string) {
    return [...this.events.values()].filter((e) => e.calendarId === cal && e.status !== "cancelled");
  }
  cancel(cal: string, id: string) {
    const e = this.events.get(this.key(cal, id));
    if (e) e.status = "cancelled";
  }
}
