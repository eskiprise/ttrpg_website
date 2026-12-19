import { defineConfig } from "vitest/config";

// One `npm test` for the whole monorepo. Each workspace has its own vitest.config.ts
// (a different environment each: shared is plain logic, backend runs the Lambda handlers
// against an in-memory DynamoDB, frontend renders React in jsdom).
export default defineConfig({
  test: {
    projects: ["shared", "backend", "frontend"],
    coverage: {
      provider: "v8",
      include: ["shared/src/**", "backend/src/**", "frontend/src/**"],
      exclude: ["**/*.test.*", "**/test/**", "**/*.d.ts"],
    },
  },
});
