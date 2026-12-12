import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    // Keep tests disconnected from any real database configured in .env.local.
    env: {
      VAULT_SESSION_SECRET: "",
      VAULT_PASSWORD_HASH: "",
      DATABASE_URL: "",
      DIRECT_URL: "",
      DATABASE_URL_UNPOOLED: "",
    },
    testTimeout: 20000,
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
