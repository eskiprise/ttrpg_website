import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// A time zone far from the club's own (Kyiv). The site shows dates in Kyiv time on purpose;
// tests run on a developer's machine in Ukraine would never notice one that quietly
// followed the browser's zone instead.
process.env.TZ = "America/Los_Angeles";

export default defineConfig({
  plugins: [react()],
  test: {
    name: "frontend",
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    setupFiles: ["src/test/setup.ts"],
    restoreMocks: true,
    // Never the real API, whatever a developer's frontend/.env says: every request in a
    // test goes through the fetch stub from src/test/api.ts.
    env: { VITE_API_BASE_URL: "http://api.test" },
  },
});
