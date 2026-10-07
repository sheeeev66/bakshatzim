import { defineConfig, devices } from "@playwright/test";

const APP_PORT = 3100;
const SHIM_PORT = 54330;
const GOOGLE_PORT = 54331;
const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl && /supabase\.(co|com)/.test(databaseUrl)) {
  throw new Error("TEST_DATABASE_URL points at Supabase. Tests truncate tables: use a throwaway local Postgres.");
}

export default defineConfig({
  testDir: "./e2e",
  workers: 1, // one shared database
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  // Needs a Postgres loaded with supabase/schema.sql: TEST_DATABASE_URL=postgres://... npm run test:e2e
  webServer: databaseUrl
    ? [
        {
          command: "node tests/support/e2e-servers.mjs",
          port: SHIM_PORT,
          env: { TEST_DATABASE_URL: databaseUrl, SHIM_PORT: String(SHIM_PORT), FAKE_GOOGLE_PORT: String(GOOGLE_PORT) },
        },
        {
          command: `npx next build && npx next start -p ${APP_PORT}`,
          url: `http://localhost:${APP_PORT}`,
          timeout: 180_000,
          env: {
            SUPABASE_URL: `http://127.0.0.1:${SHIM_PORT}`,
            SUPABASE_SERVICE_ROLE_KEY: "e2e-service-key",
            GOOGLE_CLIENT_ID: "e2e-client",
            GOOGLE_CLIENT_SECRET: "e2e-secret",
            OWNER_EMAIL: "owner@example.com",
            FAKE_GOOGLE_URL: `http://127.0.0.1:${GOOGLE_PORT}`,
            NODE_OPTIONS: "--import ./tests/support/redirect-google.mjs",
          },
        },
      ]
    : undefined,
});
