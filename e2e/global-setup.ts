import { execFileSync } from "node:child_process";
import fs from "node:fs";

export default function globalSetup() {
  for (const f of ["data/e2e.db", "data/e2e.db-wal", "data/e2e.db-shm"]) fs.rmSync(f, { force: true });
  execFileSync("npx", ["tsx", "scripts/create-admin.ts", "admin@example.com"], {
    env: { ...process.env, DATABASE_PATH: "./data/e2e.db", ADMIN_PASSWORD: "admin-password-1" },
    stdio: "inherit",
  });
}
