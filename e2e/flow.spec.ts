import { expect, test, type Page } from "@playwright/test";

// Tests share one DB and run serially in file order (workers: 1). Each project uses its own users.
const ADMIN = { email: "admin@example.com", password: "admin-password-1" };

async function login(page: Page, u: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("אימייל").fill(u.email);
  await page.getByLabel("סיסמה").fill(u.password);
  await page.getByRole("button", { name: "התחברות" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
async function logout(page: Page) {
  await page.getByRole("button", { name: "התנתקות" }).click();
  await expect(page).toHaveURL(/\/login/);
}
async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
function futureDate(days: number) {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

test("requester flow, RTL layout, and isolation", async ({ page }, info) => {
  const tag = info.project.name;
  const user = { email: `req-${tag}@example.com`, password: "password-1234" };

  await page.goto("/register");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "he");
  await noHorizontalScroll(page);
  await page.getByLabel("אימייל").fill(user.email);
  await page.getByLabel("סיסמה").fill(user.password);
  await page.getByRole("button", { name: "יצירת חשבון" }).click();
  await expect(page.getByRole("heading", { name: "בקשה חדשה" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/new-${tag}.png`, fullPage: true });

  // Browser-side validation: whitespace-only values are rejected without a server round trip.
  await page.getByLabel(/^שם/).fill("   ");
  await page.getByLabel(/^סיבה/).fill("   ");
  await page.getByRole("button", { name: "שליחת בקשה" }).click();
  await expect(page.getByText("יש להזין שם")).toBeVisible();
  await expect(page.getByText("יש להזין סיבה")).toBeVisible();

  // Submit, double-clicking the button.
  await page.getByLabel(/^שם/).fill(`דנה ${tag}`);
  await page.getByLabel(/^תאריך/).fill(futureDate(3));
  await page.getByLabel(/^סיבה/).fill(`סיבה פרטית\nשורה שנייה <b>x</b> ${tag}`);
  await page.getByRole("button", { name: "שליחת בקשה" }).dblclick();
  await expect(page.getByText("הבקשה נשלחה וממתינה לאישור")).toBeVisible();

  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "הבקשות שלי" })).toBeVisible();
  const items = page.locator("li.item", { hasText: `דנה ${tag}` });
  await expect(items).toHaveCount(1); // no duplicate from the double click
  await expect(items.getByText("ממתינה לאישור")).toBeVisible();
  await expect(items.getByText("<b>x</b>", { exact: false })).toBeVisible(); // rendered as text, not HTML
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/my-${tag}.png`, fullPage: true });

  // Not an admin: admin pages bounce to the requester's own screen.
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/my$/);
  await page.goto("/admin/settings");
  await expect(page).toHaveURL(/\/my$/);
});

test("admin: calendar required, connect, accept, decline, requester sees outcomes", async ({ page }, info) => {
  const tag = info.project.name;
  const user = { email: `req-${tag}@example.com`, password: "password-1234" };

  // Second request to decline (as requester)
  await login(page, user);
  await page.goto("/new");
  await page.getByLabel(/^שם/).fill(`לדחייה ${tag}`);
  await page.getByLabel(/^תאריך/).fill(futureDate(5));
  await page.getByLabel(/^סיבה/).fill("x");
  await page.getByRole("button", { name: "שליחת בקשה" }).click();
  await expect(page.getByText("הבקשה נשלחה וממתינה לאישור")).toBeVisible();
  await logout(page);

  await login(page, ADMIN);
  await expect(page.getByRole("heading", { name: "ניהול בקשות" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/admin-${tag}.png`, fullPage: true });

  // Start from a disconnected state (the DB is shared between the desktop and mobile projects).
  await page.goto("/admin/settings");
  const disconnect = page.getByRole("button", { name: "ניתוק חשבון Google" });
  if (await disconnect.count()) {
    await disconnect.click();
    await expect(page.getByText("חשבון Google נותק")).toBeVisible();
  }
  await page.goto("/admin");

  // Decline works even with no calendar connected.
  await page.getByRole("link", { name: new RegExp(`טיפול.*לדחייה ${tag}`) }).click();
  await page.getByLabel(/הסבר לדחייה/).fill("אין אפשרות בתאריך הזה");
  await page.getByRole("button", { name: "דחיית הבקשה" }).click();
  await expect(page.getByText("הבקשה נדחתה.")).toBeVisible();
  await expect(page.getByText("הבקשה כבר טופלה").or(page.getByRole("button", { name: "אישור הבקשה" }))).toHaveCount(0);

  // Accept is refused before a calendar is connected.
  await page.goto("/admin");
  await page.getByRole("link", { name: new RegExp(`טיפול.*דנה ${tag}`) }).click();
  await expect(page.getByText(/לא ניתן לאשר כרגע/)).toBeVisible();
  await page.getByRole("button", { name: "אישור הבקשה" }).click();
  await expect(page.getByText(/לא ניתן לאשר בקשות לפני חיבור Google/)).toBeVisible();

  // Connect (mock) and pick the secondary calendar.
  await page.goto("/admin/settings");
  await expect(page.getByText("מצב הדגמה לפיתוח בלבד")).toBeVisible();
  await noHorizontalScroll(page);
  if (await page.getByRole("button", { name: "חיבור חשבון Google" }).count()) {
    await page.getByRole("button", { name: "חיבור חשבון Google" }).click();
  }
  await expect(page.getByText("חשבון Google חובר")).toBeVisible();
  await page.getByLabel(/יומן צוות/).check();
  await page.getByRole("button", { name: "שמירת יומן יעד" }).click();
  await expect(page.getByText("יומן היעד נשמר")).toBeVisible();
  await page.screenshot({ path: `test-results/settings-${tag}.png`, fullPage: true });

  // Accept: decision and calendar confirmation are shown separately.
  await page.goto("/admin");
  await page.getByRole("link", { name: new RegExp(`טיפול.*דנה ${tag}`) }).click();
  await page.getByRole("button", { name: "אישור הבקשה" }).click();
  await expect(page.getByText("הבקשה אושרה והאירוע נוסף ליומן.")).toBeVisible();
  await expect(page.locator(".badge-accepted")).toHaveText("אושרה");
  await expect(page.locator(".sync-synced").first()).toContainText("נוספה ליומן");
  await expect(page.getByRole("button", { name: "אישור הבקשה" })).toHaveCount(0); // cannot process again
  await page.screenshot({ path: `test-results/detail-${tag}.png`, fullPage: true });
  await logout(page);

  await login(page, user);
  await page.goto("/my");
  const ok = page.locator("li.item", { hasText: `דנה ${tag}` });
  await expect(ok.locator(".badge-accepted")).toHaveText("אושרה");
  await expect(ok.locator(".sync-synced")).toContainText("נוספה ליומן");
  const declined = page.locator("li.item", { hasText: `לדחייה ${tag}` });
  await expect(declined.locator(".badge-declined")).toHaveText("נדחתה");
  await expect(declined.getByText("אין אפשרות בתאריך הזה")).toBeVisible();
  await expect(declined.locator(".sync-synced, .sync-pending, .sync-failed")).toHaveCount(0);

  // Another requester's request id is not readable through the admin route.
  await page.goto("/admin/requests/00000000-0000-0000-0000-000000000000");
  await expect(page).toHaveURL(/\/my$/);
});
