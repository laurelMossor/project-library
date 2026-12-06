import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    setupFiles: ["tests/db/setup.ts"],
    globalSetup: ["tests/db/reseed-after.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
  },
  resolve: {
    alias: [
      { find: "server-only", replacement: resolve(__dirname, "tests/db/empty.ts") },
      { find: /^@\//, replacement: `${resolve(__dirname, "src")}/` },
    ],
  },
});
