// Shared by the browser form and the server. Pure: no server-only imports.
import { isValidDateString, addDays } from "./dates";

export const LIMITS = { name: 100, reason: 2000, declineReason: 500, maxDaysAhead: 730 } as const;

export type FieldErrors = Partial<Record<"name" | "date" | "reason", string>>;

export interface RequestInput {
  name: string;
  date: string;
  reason: string;
}

export function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function validateRequestInput(
  raw: { name?: unknown; date?: unknown; reason?: unknown },
  today: string,
): { ok: true; value: RequestInput } | { ok: false; errors: FieldErrors } {
  const name = normalizeText(raw.name);
  const reason = normalizeText(raw.reason);
  const date = typeof raw.date === "string" ? raw.date.trim() : "";
  const errors: FieldErrors = {};

  if (!name) errors.name = "יש להזין שם";
  else if (name.length > LIMITS.name) errors.name = `השם ארוך מדי (עד ${LIMITS.name} תווים)`;
  else if (CONTROL_CHARS.test(name) || name.includes("\n")) errors.name = "השם מכיל תווים לא תקינים";

  if (!date) errors.date = "יש לבחור תאריך";
  else if (!isValidDateString(date)) errors.date = "התאריך אינו תקין";
  else if (date < today) errors.date = "לא ניתן לבחור תאריך שעבר";
  else if (date > addDays(today, LIMITS.maxDaysAhead)) errors.date = "התאריך רחוק מדי";

  if (!reason) errors.reason = "יש להזין סיבה";
  else if (reason.length > LIMITS.reason) errors.reason = `הסיבה ארוכה מדי (עד ${LIMITS.reason} תווים)`;
  else if (CONTROL_CHARS.test(reason)) errors.reason = "הסיבה מכילה תווים לא תקינים";

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, date, reason } };
}
