import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    // Database tests talk to a remote Neon branch, a slow round trip each.
    testTimeout: 45000,
    hookTimeout: 45000,
    include: ["tests/**/*.test.ts"],
    // Checks the database URL and pins Prisma to it before each file loads.
    setupFiles: ["tests/support/setup.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
