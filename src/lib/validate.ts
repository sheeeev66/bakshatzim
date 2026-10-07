import { MAX_DAYS_AHEAD, addDays, isValidDate, today } from "./dates";

export const LIMITS = { name: 100, reason: 2000 } as const;

export type RequestInput = { name: string; date: string; reason: string };

export function parseRequest(
  form: FormData,
  now: Date = new Date(),
): { value: RequestInput } | { error: string } {
  const text = (key: string) => {
    const raw = form.get(key);
    // browsers send textarea line breaks as \r\n; store plain \n
    return typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  };
  const name = text("name");
  const date = text("date");
  const reason = text("reason");

  if (!name) return { error: "יש להזין שם." };
  if (name.length > LIMITS.name) return { error: `השם ארוך מדי (עד ${LIMITS.name} תווים).` };
  if (!isValidDate(date)) return { error: "יש לבחור תאריך תקין." };
  const first = today(now);
  if (date < first) return { error: "אי אפשר לבקש תאריך שעבר." };
  if (date > addDays(first, MAX_DAYS_AHEAD)) return { error: "התאריך רחוק מדי." };
  if (!reason) return { error: "יש לכתוב את הסיבה." };
  if (reason.length > LIMITS.reason) {
    return { error: `הסיבה ארוכה מדי (עד ${LIMITS.reason} תווים).` };
  }
  return { value: { name, date, reason } };
}
