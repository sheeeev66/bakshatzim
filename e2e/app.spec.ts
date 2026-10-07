import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const GOOGLE = "http://127.0.0.1:54331/__control";

test.skip(!DATABASE_URL, "set TEST_DATABASE_URL to a Postgres loaded with supabase/schema.sql");

const pool = new pg.Pool({ connectionString: DATABASE_URL });
test.afterAll(() => pool.end());

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function seed(name: string, date: string, status = "pending", eventAdded = false) {
  const { rows } = await pool.query(
    "insert into requests (name, date, reason, status, event_added) values ($1,$2,$3,$4,$5) returning id",
    [name, date, `הסיבה של ${name}`, status, eventAdded],
  );
  return rows[0].id as string;
}
const dbStatus = async (name: string) =>
  (await pool.query("select status, event_added from requests where name=$1", [name])).rows[0];
const calendarEvents = async (request: import("@playwright/test").APIRequestContext) =>
  (await (await request.get(`${GOOGLE}/events`)).json()) as { id: string; summary: string; status: string; start?: { date: string } }[];
const failGoogle = (request: import("@playwright/test").APIRequestContext, what: string[]) =>
  request.post(`${GOOGLE}/fail`, { data: what });

/**
 * Sign in through the real flow. The app's own /api/auth/google route runs for real; only Google's consent
 * screen is replaced, by sending the browser straight back to the callback with a chosen authorization code.
 * (Playwright cannot intercept a redirect hop, so the hop to accounts.google.com is rewritten here.)
 */
async function signIn(page: Page, code = "OWNER") {
  await page.route("**/api/auth/google", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const google = new URL(response.headers()["location"]);
    expect(google.host).toBe("accounts.google.com");
    expect(google.searchParams.get("access_type")).toBe("offline");
    expect(google.searchParams.get("prompt")).toBe("consent");
    expect(google.searchParams.get("scope")).toContain("calendar.events");
    const callback = `${google.searchParams.get("redirect_uri")}?code=${code}&state=${google.searchParams.get("state")}`;
    await route.fulfill({ status: 302, headers: { ...response.headers(), location: callback } });
  });
  await page.goto("/admin");
  await page.getByRole("link", { name: "התחברות עם Google" }).click();
}
// Next.js adds its own role=alert route announcer, so target our notices explicitly.
const alert = (page: Page) => page.locator('[role="alert"].notice');
const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
const tab = (page: Page, label: string) => page.getByRole("link", { name: new RegExp(label) });

test.beforeEach(async ({ request }) => {
  await pool.query("truncate requests, sessions");
  await request.post(`${GOOGLE}/reset`);
});

test.describe("public form", () => {
  test("anyone can submit a request, with no account", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("שם", { exact: true }).fill("דנה כהן");
    await page.getByLabel("תאריך").fill(inDays(20));
    await page.getByLabel("סיבה").fill("אירוע משפחתי\nבשורה שנייה");
    await page.getByRole("button", { name: "שליחת בקשה" }).click();
    await expect(page.getByRole("status")).toContainText("הבקשה נשלחה לאישור");
    const { rows } = await pool.query("select name, reason, status from requests");
    expect(rows).toEqual([{ name: "דנה כהן", reason: "אירוע משפחתי\nבשורה שנייה", status: "pending" }]);
  });

  test("browser blocks an empty form; server rejects a past date and keeps what was typed", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "שליחת בקשה" }).click();
    expect((await pool.query("select 1 from requests")).rows).toHaveLength(0);
    await expect(page.getByLabel("שם", { exact: true })).toBeFocused();

    // bypass the browser-side min/required to prove the server enforces them too
    await page.evaluate(() => document.querySelectorAll("input,textarea").forEach((el) => { el.removeAttribute("min"); el.removeAttribute("required"); }));
    await page.getByLabel("שם", { exact: true }).fill("רון");
    await page.getByLabel("תאריך").fill("2020-01-01");
    await page.getByLabel("סיבה").fill("סיבה שלי");
    await page.getByRole("button", { name: "שליחת בקשה" }).click();
    await expect(alert(page)).toContainText("אי אפשר לבקש תאריך שעבר");
    await expect(page.getByLabel("סיבה")).toHaveValue("סיבה שלי");
    await expect(page.getByLabel("שם", { exact: true })).toHaveValue("רון");
    expect((await pool.query("select 1 from requests")).rows).toHaveLength(0);
  });

  test("the honeypot is invisible to people and keyboard users", async ({ page }) => {
    await page.goto("/");
    const trap = page.locator("input[name=website]");
    await expect(trap).toHaveAttribute("tabindex", "-1");
    expect(await trap.evaluate((el) => el.closest("[aria-hidden=true]") !== null)).toBe(true);
    const box = await trap.boundingBox();
    expect(box === null || box.x < -1000 || box.x > 5000).toBe(true);
  });
});

test.describe("owner access", () => {
  test("the admin page shows nothing but a login to visitors", async ({ page }) => {
    await seed("סודי", inDays(5));
    await page.goto("/admin");
    await expect(page.getByRole("link", { name: "התחברות עם Google" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("סודי");
  });

  test("a different Google account is refused", async ({ page }) => {
    await seed("סודי", inDays(5));
    await signIn(page, "INTRUDER");
    await expect(alert(page)).toContainText("אינו מורשה");
    await expect(page.locator("body")).not.toContainText("סודי");
    expect((await pool.query("select 1 from sessions")).rows).toHaveLength(0);
  });

  test("declining the calendar permission blocks sign-in", async ({ page }) => {
    await signIn(page, "NOCAL");
    await expect(alert(page)).toContainText("הרשאה ליומן");
  });

  test("a forged state is rejected (CSRF)", async ({ page }) => {
    await page.goto("/api/auth/callback?code=OWNER&state=forged");
    await expect(alert(page)).toContainText("ההתחברות נכשלה");
  });

  test("owner signs in, the session cookie is httpOnly, and logout locks the page again", async ({ page, context }) => {
    await seed("דנה", inDays(5));
    await signIn(page);
    await expect(page.getByRole("heading", { name: "ניהול בקשות" })).toBeVisible();
    await expect(card(page, "דנה")).toBeVisible();
    const session = (await context.cookies()).find((c) => c.name === "bk_session")!;
    expect(session.httpOnly).toBe(true);
    expect(session.sameSite).toBe("Lax");

    await page.getByRole("button", { name: "התנתקות" }).click();
    await expect(page.getByRole("link", { name: "התחברות עם Google" })).toBeVisible();
    await page.reload();
    await expect(page.locator("body")).not.toContainText("דנה");
  });
});

test.describe("managing requests", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("accept creates the calendar event and moves the request to Accepted", async ({ page, request }) => {
    await seed("דנה", "2030-05-10");
    await page.goto("/admin");
    await expect(tab(page, "ממתינות")).toContainText("1");
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await expect(page.getByRole("status").first()).toContainText("האירוע נוסף ליומן");
    await expect(card(page, "דנה")).toHaveCount(0);

    const events = await calendarEvents(request);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ summary: "בקש״צ — דנה", start: { date: "2030-05-10" }, status: "confirmed" });
    expect(JSON.stringify(events[0])).not.toContain("הסיבה"); // the reason never reaches the calendar

    await tab(page, "אושרו").click();
    await expect(card(page, "דנה")).toContainText("נוסף ליומן ✓");
    await expect(card(page, "דנה").getByRole("button", { name: "הוספה ליומן" })).toHaveCount(0);
  });

  test("when the event cannot be created the request is still accepted and an Add event button recovers it", async ({ page, request }) => {
    await seed("דנה", "2030-05-10");
    await failGoogle(request, ["insert"]);
    await page.goto("/admin");
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await expect(page.getByRole("status").first()).toContainText("הוספת האירוע ליומן נכשלה");
    expect(await dbStatus("דנה")).toEqual({ status: "accepted", event_added: false });

    await tab(page, "אושרו").click();
    await expect(card(page, "דנה")).toContainText("עדיין לא נוסף ליומן");
    await card(page, "דנה").getByRole("button", { name: "הוספה ליומן" }).click(); // still failing
    await expect(page.getByRole("status").first()).toContainText("נכשלה");
    await expect(card(page, "דנה").getByRole("button", { name: "הוספה ליומן" })).toBeVisible();

    await failGoogle(request, []);
    await card(page, "דנה").getByRole("button", { name: "הוספה ליומן" }).click();
    await expect(page.getByRole("status").first()).toContainText("האירוע נוסף ליומן");
    await expect(card(page, "דנה")).toContainText("נוסף ליומן ✓");
    expect(await calendarEvents(request)).toHaveLength(1);
    expect(await dbStatus("דנה")).toEqual({ status: "accepted", event_added: true });
  });

  test("revoked Google access still accepts the request and explains the missing event", async ({ page, request }) => {
    await seed("דנה", "2030-05-10");
    await failGoogle(request, ["token"]);
    await page.goto("/admin");
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await expect(page.getByRole("status").first()).toContainText("נכשלה");
    expect(await dbStatus("דנה")).toEqual({ status: "accepted", event_added: false });
  });

  test("decline moves it to Declined, and undo brings it back", async ({ page }) => {
    await seed("רון", "2030-05-10");
    await page.goto("/admin");
    await card(page, "רון").getByRole("button", { name: "דחייה" }).click();
    await expect(card(page, "רון")).toHaveCount(0);
    await tab(page, "נדחו").click();
    await expect(card(page, "רון")).toBeVisible();
    await card(page, "רון").getByRole("button", { name: "החזרה להמתנה" }).click();
    await expect(page.getByRole("status").first()).toContainText("הוחזרה להמתנה");
    await tab(page, "ממתינות").click();
    await expect(card(page, "רון")).toBeVisible();
  });

  test("undoing an accepted request removes its calendar event; accepting again restores it", async ({ page, request }) => {
    await seed("דנה", "2030-05-10");
    await page.goto("/admin");
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await tab(page, "אושרו").click();
    await card(page, "דנה").getByRole("button", { name: "החזרה להמתנה" }).click();
    await expect(page.getByRole("status").first()).toContainText("הוחזרה להמתנה");
    expect((await calendarEvents(request))[0].status).toBe("cancelled");

    await tab(page, "ממתינות").click();
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await expect(page.getByRole("status").first()).toContainText("האירוע נוסף ליומן");
    const events = await calendarEvents(request);
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("confirmed"); // restored, not silently skipped by the 409
  });

  test("if the calendar event cannot be removed, the request stays accepted", async ({ page, request }) => {
    await seed("דנה", "2030-05-10");
    await page.goto("/admin");
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click();
    await failGoogle(request, ["delete"]);
    await tab(page, "אושרו").click();
    await card(page, "דנה").getByRole("button", { name: "החזרה להמתנה" }).click();
    await expect(page.getByRole("status").first()).toContainText("מחיקת האירוע מהיומן נכשלה");
    await expect(card(page, "דנה")).toBeVisible();
    expect(await dbStatus("דנה")).toEqual({ status: "accepted", event_added: true });
  });

  test("warns about an already accepted request and about existing calendar events, but still allows accepting", async ({ page, request }) => {
    await seed("ראשון", "2030-06-01", "accepted", true);
    await seed("שני", "2030-06-01");
    await seed("שלישי", "2030-06-02");
    await seed("רביעי", "2030-06-03");
    await request.post(`${GOOGLE}/seed`, { data: { id: "ext1", summary: "פגישה", status: "confirmed", start: { date: "2030-06-02" }, end: { date: "2030-06-03" } } });
    await request.post(`${GOOGLE}/seed`, { data: { id: "ext2", summary: "ארוע", status: "confirmed", start: { dateTime: "2030-06-02T10:00:00+03:00" }, end: { dateTime: "2030-06-02T11:00:00+03:00" } } });
    await page.goto("/admin");
    await expect(card(page, "שני")).toContainText("כבר אושרה בקשה אחרת");
    await expect(card(page, "שלישי")).toContainText("יש 2 אירועים ביומן");
    await expect(card(page, "רביעי")).not.toContainText("ביומן בתאריך");
    await expect(card(page, "רביעי")).not.toContainText("כבר אושרה");
    await card(page, "שלישי").getByRole("button", { name: "אישור" }).click();
    await expect(page.getByRole("status").first()).toContainText("האירוע נוסף ליומן");
  });

  test("a failing calendar check is reported instead of silently showing no conflicts", async ({ page, request }) => {
    await seed("דנה", "2030-06-02");
    await failGoogle(request, ["list"]);
    await page.goto("/admin");
    await expect(page.getByRole("status")).toContainText("לא הצלחנו לבדוק התנגשויות");
    await expect(card(page, "דנה")).toBeVisible(); // the page still works
  });

  test("search by name keeps the tab, escapes wildcards, and can be cleared", async ({ page }) => {
    await seed("דנה כהן", "2030-05-10");
    await seed("דנה לוי", "2030-05-11");
    await seed("100% בטוח", "2030-05-12");
    await seed("רון", "2030-05-13", "declined");
    await page.goto("/admin");
    await page.getByRole("searchbox", { name: "חיפוש לפי שם" }).fill("דנה");
    await page.getByRole("button", { name: "חיפוש", exact: true }).click();
    await expect(page.getByRole("listitem")).toHaveCount(2);
    await page.getByRole("searchbox").fill("%");
    await page.getByRole("button", { name: "חיפוש", exact: true }).click();
    await expect(page.getByRole("listitem")).toHaveCount(1);
    await expect(card(page, "100% בטוח")).toBeVisible();
    await page.getByRole("searchbox").fill("אין כזה");
    await page.getByRole("button", { name: "חיפוש", exact: true }).click();
    await expect(page.getByText("לא נמצאו בקשות עם השם הזה")).toBeVisible();
    await page.getByRole("link", { name: "ניקוי" }).click();
    await expect(page.getByRole("listitem")).toHaveCount(3);
    await tab(page, "נדחו").click();
    await expect(card(page, "רון")).toBeVisible();
  });

  test("bulk delete: select some, confirm, only those are removed; cancelling removes nothing", async ({ page, request }) => {
    await seed("א", "2030-05-10");
    await seed("ב", "2030-05-11");
    await seed("ג", "2030-05-12");
    await page.goto("/admin");

    await card(page, "א").getByRole("checkbox").check();
    await card(page, "ב").getByRole("checkbox").check();
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByRole("button", { name: "מחיקת הנבחרים" }).click();
    expect((await pool.query("select 1 from requests")).rows).toHaveLength(3);

    let message = "";
    page.once("dialog", (dialog) => { message = dialog.message(); return dialog.accept(); });
    await page.getByRole("button", { name: "מחיקת הנבחרים" }).click();
    await expect(page.getByRole("status").first()).toContainText("נמחקו");
    expect(message).toContain("2");
    expect(message).toContain("לא יימחקו"); // warns that calendar events stay
    await expect(page.getByRole("listitem")).toHaveCount(1);
    await expect(card(page, "ג")).toBeVisible();
    expect(await calendarEvents(request)).toHaveLength(0);
  });

  test("select-all and bulk delete empties the tab; deleting with nothing selected only warns", async ({ page }) => {
    await seed("א", "2030-05-10");
    await seed("ב", "2030-05-11");
    await page.goto("/admin");
    await page.getByRole("button", { name: "מחיקת הנבחרים" }).click();
    await expect(page.getByRole("status").first()).toContainText("לא נבחרו בקשות");
    await page.getByLabel("בחירת הכל").check();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "מחיקת הנבחרים" }).click();
    await expect(page.getByText("אין בקשות ממתינות")).toBeVisible();
    expect((await pool.query("select 1 from requests")).rows).toHaveLength(0);
  });

  test("a stale page cannot decide a request twice", async ({ page, browser }) => {
    await seed("דנה", "2030-05-10");
    await page.goto("/admin");
    const other = await (await browser.newContext({ storageState: await page.context().storageState() })).newPage();
    await other.goto("/admin");
    await card(other, "דנה").getByRole("button", { name: "דחייה" }).click();
    await card(page, "דנה").getByRole("button", { name: "אישור" }).click(); // stale: already declined elsewhere
    await expect(page.getByRole("status").first()).toContainText("כבר טופלה");
    expect(await dbStatus("דנה")).toEqual({ status: "declined", event_added: false });
  });
});

test.describe("quality", () => {
  test("no horizontal scrolling and no accessibility violations on the public page", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  });

  test("owner dashboard: layout, long names and accessibility", async ({ page }) => {
    await seed("ש".repeat(100), "2030-05-10");
    await seed("דנה", "2030-05-11", "accepted", false);
    await seed("רון", "2030-05-12", "accepted", true);
    await signIn(page);
    for (const label of ["ממתינות", "אושרו"]) {
      await tab(page, label).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), label).toBe(true);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0].html}`), label).toEqual([]);
    }
  });

  test("dark mode keeps the dashboard accessible (contrast)", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await seed("דנה", "2030-05-11");
    await seed("רון", "2030-05-12", "accepted", false);
    await signIn(page);
    for (const label of ["ממתינות", "אושרו"]) {
      await tab(page, label).click();
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0].html}`), label).toEqual([]);
    }
  });

  test("login page is accessible", async ({ page }) => {
    await page.goto("/admin");
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  });
});
