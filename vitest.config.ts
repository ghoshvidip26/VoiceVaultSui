import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  if (mode === "live" && existsSync(".env.local")) process.loadEnvFile(".env.local");
  return {
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    test: { include: [mode === "live" ? "tests/live/*.test.ts" : "tests/*.test.ts"], testTimeout: 60_000 },
  };
});
