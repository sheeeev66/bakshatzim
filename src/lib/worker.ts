import { googleMockEnabled, isProduction } from "./config";
import { getDeps } from "./deps";
import { log } from "./log";
import { runDueSyncs } from "./sync";

const INTERVAL_MS = 30_000;
const g = globalThis as unknown as { __bkWorker?: NodeJS.Timeout };

function assertProductionConfig() {
  if (!isProduction()) return;
  googleMockEnabled(); // throws if the mock is enabled in production
  const missing = ["APP_URL", "TOKEN_ENCRYPTION_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"].filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  if (Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, "base64").length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes (base64)");
  if (!process.env.APP_URL!.startsWith("https://")) throw new Error("APP_URL must be https in production");
}

/** Single in-process retry loop: picks up interrupted and failed calendar syncs. No external queue needed. */
export function startBackground() {
  assertProductionConfig();
  if (g.__bkWorker) return;
  let running = false;
  g.__bkWorker = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runDueSyncs(getDeps());
    } catch {
      log("worker.error");
    } finally {
      running = false;
    }
  }, INTERVAL_MS);
  g.__bkWorker.unref();
}
