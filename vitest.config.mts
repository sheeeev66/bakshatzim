import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root("./src"),
      "server-only": root("./tests/stubs/server-only.ts"),
    },
  },
  // DB-backed files share one database and truncate it, so files must not run in parallel.
  test: { environment: "node", include: ["tests/**/*.test.ts"], fileParallelism: false },
});
