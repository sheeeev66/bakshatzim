export type GoogleErrorKind =
  | "auth" // invalid_grant / revoked / 401
  | "not_found"
  | "forbidden" // insufficient permission on calendar
  | "rate_limited"
  | "transient" // timeouts, network, 5xx
  | "invalid"; // 400 etc. — retrying will not help

export class GoogleError extends Error {
  constructor(
    public kind: GoogleErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "GoogleError";
  }
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string; // only present on code exchange
  expiresInSec: number;
  scope: string;
}

export interface CalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: "owner" | "writer";
}

export interface CalendarEvent {
  id: string;
  status: "confirmed" | "tentative" | "cancelled";
  start?: string;
  end?: string;
}

export interface AllDayEventInput {
  id: string; // client-supplied, base32hex
  summary: string;
  description: string;
  date: string; // YYYY-MM-DD
  endDateExclusive: string;
  requestId: string;
}

export interface GoogleApi {
  readonly isMock: boolean;
  buildAuthUrl(p: { state: string; codeChallenge: string }): string;
  exchangeCode(code: string, codeVerifier: string): Promise<TokenSet>;
  refreshAccessToken(refreshToken: string): Promise<TokenSet>;
  revoke(token: string): Promise<void>;
  listWritableCalendars(accessToken: string): Promise<CalendarInfo[]>;
  getEvent(accessToken: string, calendarId: string, eventId: string): Promise<CalendarEvent | null>;
  /** Returns "exists" when Google answers 409 (the id is already taken on that calendar). */
  insertEvent(accessToken: string, calendarId: string, ev: AllDayEventInput): Promise<"created" | "exists">;
  /** Re-confirm an event that was deleted (status=cancelled) so the id can be reused. */
  restoreEvent(accessToken: string, calendarId: string, ev: AllDayEventInput): Promise<void>;
}
