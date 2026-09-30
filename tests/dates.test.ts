import { describe, expect, it } from "vitest";
import { addDays, allDayEnd, formatDate, isValidDateString, todayInJerusalem } from "../src/lib/dates";
import { validateRequestInput } from "../src/lib/validation";

describe("dates", () => {
  it("computes Jerusalem 'today' across the UTC boundary (summer, UTC+3)", () => {
    expect(todayInJerusalem(new Date("2026-06-30T20:59:59Z"))).toBe("2026-06-30");
    expect(todayInJerusalem(new Date("2026-06-30T21:00:00Z"))).toBe("2026-07-01");
  });
  it("handles winter time (UTC+2)", () => {
    expect(todayInJerusalem(new Date("2026-01-15T21:59:59Z"))).toBe("2026-01-15");
    expect(todayInJerusalem(new Date("2026-01-15T22:00:00Z"))).toBe("2026-01-16");
  });
  it("uses an exclusive end date, including month/year/leap rollovers", () => {
    expect(allDayEnd("2026-10-05")).toBe("2026-10-06");
    expect(allDayEnd("2026-12-31")).toBe("2027-01-01");
    expect(allDayEnd("2028-02-28")).toBe("2028-02-29");
    expect(allDayEnd("2027-02-28")).toBe("2027-03-01");
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29"); // DST change day in Israel
  });
  it("rejects impossible dates", () => {
    for (const d of ["2026-02-30", "2026-13-01", "2026-1-1", "abc", "", "2026-00-10"]) expect(isValidDateString(d)).toBe(false);
    expect(isValidDateString("2028-02-29")).toBe(true);
  });
  it("formats without shifting", () => {
    expect(formatDate("2026-10-05")).toBe("05.10.2026");
  });
});

describe("validation", () => {
  const today = "2026-09-30";
  const ok = { name: "ישראל", date: "2026-09-30", reason: "סיבה" };
  it("accepts same-day", () => expect(validateRequestInput(ok, today).ok).toBe(true));
  it("rejects past dates", () => {
    const r = validateRequestInput({ ...ok, date: "2026-09-29" }, today);
    expect(r.ok).toBe(false);
  });
  it("rejects whitespace-only and oversized values", () => {
    const r = validateRequestInput({ name: "   ", date: "2026-10-01", reason: "\n \t" }, today);
    expect(r).toMatchObject({ ok: false, errors: { name: expect.any(String), reason: expect.any(String) } });
    expect(validateRequestInput({ ...ok, name: "א".repeat(101) }, today).ok).toBe(false);
    expect(validateRequestInput({ ...ok, reason: "א".repeat(2001) }, today).ok).toBe(false);
  });
  it("rejects invalid and far-future dates", () => {
    expect(validateRequestInput({ ...ok, date: "2026-02-31" }, today).ok).toBe(false);
    expect(validateRequestInput({ ...ok, date: "2030-01-01" }, today).ok).toBe(false);
  });
  it("trims values", () => {
    const r = validateRequestInput({ name: "  שם  ", date: "2026-10-01", reason: " x " }, today);
    expect(r).toMatchObject({ ok: true, value: { name: "שם", reason: "x" } });
  });
});
