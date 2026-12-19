import { defineConfig } from "vitest/config";

// What the Lambda runs in. Which month a game belongs to is decided by Kyiv's calendar
// explicitly (see kyivMonth), not by whatever zone the machine happens to be in.
process.env.TZ = "UTC";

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
