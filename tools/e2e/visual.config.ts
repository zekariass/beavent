import { defineConfig } from "@playwright/test";

/**
 * Visual QA (docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md §9): renders every app in Amharic and English,
 * light and dark, at phone and desktop widths, and writes screenshots to test-results/visual/ for review.
 * Needs the same running stack as the e2e tests:
 *   API_LOG=/path/to/api.log WEB_URL=http://localhost:3000 MOBILE_URL=http://localhost:19006 \
 *   BUSINESS_MOBILE_URL=http://localhost:19007 npm run visual
 * (ADMIN_PATH, default "ops", is the secret prefix of the admin console)
 */
export default defineConfig({
  globalSetup: "./global-setup.ts",
  testDir: "./visual",
  outputDir: "./test-results/visual-run",
  timeout: 240_000,
  workers: 1,
  // Pages of the Expo dev servers bundle each route on first use: the first look at a screen can take a few seconds.
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  use: { actionTimeout: 60_000, navigationTimeout: 60_000, trace: "retain-on-failure" },
});
