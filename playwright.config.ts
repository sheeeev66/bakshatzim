import { defineConfig, devices } from "@playwright/test";

// E2E runs against `next dev` with the labelled Google MOCK (GOOGLE_MOCK=1, refused in production).
// It verifies the UI/RTL and the full approval flow, NOT the real Google integration.
const PORT = 3100;
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, locale: "he-IL", timezoneId: "Asia/Jerusalem", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" } } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: { executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" } } },
  ],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      GOOGLE_MOCK: "1",
      APP_URL: `http://localhost:${PORT}`,
      DATABASE_PATH: "./data/e2e.db",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
    },
  },
});
