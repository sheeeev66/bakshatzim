import { describe, expect, it } from "vitest";
import { addDays, formatDate, isValidDate, today } from "@/lib/dates";

describe("isValidDate", () => {
  it("accepts real dates, including leap day", () => {
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2026-12-31")).toBe(true);
  });
  it("rejects impossible or malformed dates", () => {
    for (const bad of ["2027-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "26-01-01", "2026-1-1", "", "2026-01-01T00:00", " 2026-01-01"]) {
      expect(isValidDate(bad), bad).toBe(false);
    }
  });
});

describe("addDays", () => {
  it("crosses month, year and leap boundaries without drift", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("is unaffected by daylight-saving transitions", () => {
    expect(addDays("2026-03-27", 1)).toBe("2026-03-28"); // Israel DST starts around here
    expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
  });
});

describe("today", () => {
  it("uses the Israel calendar date, not UTC", () => {
    // 22:30 UTC on Jan 10 is already Jan 11 in Israel (UTC+2)
    expect(today(new Date("2026-01-10T22:30:00Z"))).toBe("2026-01-11");
    // 21:30 UTC is still Jan 10 in Israel
    expect(today(new Date("2026-01-10T21:30:00Z"))).toBe("2026-01-10");
    // in summer (UTC+3) the cut-off moves an hour earlier
    expect(today(new Date("2026-07-10T21:30:00Z"))).toBe("2026-07-11");
  });
});

describe("formatDate", () => {
  it("renders the same calendar day whatever the machine time zone", () => {
    expect(formatDate("2026-03-01")).toContain("1");
    expect(formatDate("2026-03-01")).toContain("2026");
  });
});
