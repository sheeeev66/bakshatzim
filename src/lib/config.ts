import path from "node:path";

export function appUrl(): string {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function googleRedirectUri(): string {
  return `${appUrl()}/api/google/callback`;
}

export function databasePath(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATABASE_PATH || "./data/bakshatzim.db");
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function googleMockEnabled(): boolean {
  if (process.env.GOOGLE_MOCK !== "1") return false;
  if (isProduction()) {
    throw new Error("GOOGLE_MOCK is not allowed in production");
  }
  return true;
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
] as const;
