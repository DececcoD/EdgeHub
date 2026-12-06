import { defineConfig, devices } from "@playwright/test";

/**
 * The suite always runs against its OWN fresh server, on its own port, in
 * mock data mode (sprint stage 8). Before this it used port 3000 with
 * reuseExistingServer: true, so with the real-mode app already running it
 * silently tested that app instead - 7 specs then fail for want of mock
 * fixtures (or, worse, could pass against the wrong data). Every spec here
 * assumes the mock fixtures, so mock mode is set below, not left to the
 * caller's environment or .env.
 *
 * Note: `npm run build` writes .next, which a running `npm run start` on
 * port 3000 also serves from - stop the app before running this suite and
 * rebuild it afterwards (see README).
 */
const E2E_PORT = 3100;
const E2E_URL = `http://localhost:${E2E_PORT}`;

/**
 * The mock-mode demo user's data (bets/alerts/watchlist/bankroll) lives in
 * a single in-process Map, shared by every request the dev server handles.
 * Running specs in parallel would let them race on that shared state, so
 * this suite runs fully serially - one worker, no parallel test files.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: E2E_URL,
    trace: "retain-on-failure"
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Always a production server, never `next dev`: dev mode's HMR/React
  // Refresh legitimately needs `eval()`, which the app's CSP (script-src
  // 'self' 'unsafe-inline', deliberately no 'unsafe-eval' - see
  // middleware.ts) blocks and logs as a console error on every route,
  // which the smoke spec would otherwise misreport as a real bug.
  webServer: {
    command: `npm run build && npm run start -- -p ${E2E_PORT}`,
    url: `${E2E_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    // Demo-admin is off unless explicitly enabled (lib/auth/user-store.ts,
    // deployment safety). The e2e server is local, and admin.spec.ts checks
    // the demo account reaches /admin, so enable it for this server only.
    // Merged over the inherited environment, not a replacement for it, and
    // over .env (Next never overrides a variable already set).
    env: { USE_MOCK_DATA: "true", DEMO_ADMIN_ENABLED: "true" }
  }
});
