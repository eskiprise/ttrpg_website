import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "backend",
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Table names, bot token parameter, allowed origins… — set before any handler module
    // is imported, since api.ts and lib/* read some of them at import time.
    setupFiles: ["test/setup.ts"],
    restoreMocks: true,
  },
});
