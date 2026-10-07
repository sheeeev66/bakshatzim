// Starts the PostgREST stand-in (real Postgres underneath) and the fake Google for Playwright.
import { startFakeGoogle } from "./fake-google.mjs";
import { startShim } from "./rest-shim.mjs";

const shim = await startShim({ databaseUrl: process.env.TEST_DATABASE_URL, port: Number(process.env.SHIM_PORT) });
await startFakeGoogle(Number(process.env.FAKE_GOOGLE_PORT));
console.log("e2e servers ready", shim.port);
