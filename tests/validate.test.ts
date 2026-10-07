import { describe, expect, it } from "vitest";
import { LIMITS, parseRequest } from "@/lib/validate";

const NOW = new Date("2026-06-15T09:00:00Z"); // 2026-06-15 in Israel

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
const good = { name: "דנה כהן", date: "2026-07-01", reason: "אירוע משפחתי" };

describe("parseRequest", () => {
  it("accepts a valid request and trims whitespace", () => {
    expect(parseRequest(form({ ...good, name: "  דנה כהן  ", reason: " סיבה\n" }), NOW)).toEqual({
      value: { name: "דנה כהן", date: "2026-07-01", reason: "סיבה" },
    });
  });
  it("normalizes browser line breaks (CRLF) to LF so they count and store as one character", () => {
    const result = parseRequest(form({ ...good, reason: "א\r\nב\rג" }), NOW);
    expect(result).toEqual({ value: { ...good, reason: "א\nב\nג" } });
    const exactly = "א\r\n".repeat(LIMITS.reason / 2 - 1) + "אא"; // LIMITS.reason chars once normalized
    expect("value" in parseRequest(form({ ...good, reason: exactly }), NOW)).toBe(true);
  });
  it("accepts today and the furthest allowed day", () => {
    expect("value" in parseRequest(form({ ...good, date: "2026-06-15" }), NOW)).toBe(true);
    expect("value" in parseRequest(form({ ...good, date: "2028-06-14" }), NOW)).toBe(true);
  });
  it("rejects yesterday and dates beyond two years", () => {
    expect("error" in parseRequest(form({ ...good, date: "2026-06-14" }), NOW)).toBe(true);
    expect("error" in parseRequest(form({ ...good, date: "2028-06-15" }), NOW)).toBe(true);
  });
  it("rejects missing, blank or whitespace-only fields", () => {
    for (const field of ["name", "date", "reason"]) {
      expect("error" in parseRequest(form({ ...good, [field]: "   " }), NOW), field).toBe(true);
      const data = form(good);
      data.delete(field);
      expect("error" in parseRequest(data, NOW), `${field} missing`).toBe(true);
    }
  });
  it("rejects impossible dates", () => {
    expect("error" in parseRequest(form({ ...good, date: "2026-02-30" }), NOW)).toBe(true);
  });
  it("enforces length limits exactly", () => {
    expect("value" in parseRequest(form({ ...good, name: "א".repeat(LIMITS.name) }), NOW)).toBe(true);
    expect("error" in parseRequest(form({ ...good, name: "א".repeat(LIMITS.name + 1) }), NOW)).toBe(true);
    expect("value" in parseRequest(form({ ...good, reason: "א".repeat(LIMITS.reason) }), NOW)).toBe(true);
    expect("error" in parseRequest(form({ ...good, reason: "א".repeat(LIMITS.reason + 1) }), NOW)).toBe(true);
  });
  it("ignores file uploads posted in place of text", () => {
    const data = form(good);
    data.set("name", new File(["x"], "x.txt"));
    expect("error" in parseRequest(data, NOW)).toBe(true);
  });
});
