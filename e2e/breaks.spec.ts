import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * Responsible-gambling stage D (audit M15.04): cool-off and self-exclusion
 * close betting signals and can't be shortened; a self-exclusion outlives
 * account deletion; a session reminder offers a break.
 * Mock auth, mock data (playwright.config.ts).
 */

// This spec signs up four accounts. Without a distinct client address every e2e signup shares one per-client
// bucket (10 a minute, lib/security/rate-limit.ts), and the full run trips it. The limiter itself is unchanged.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.40" } });

async function signUp(page: import("@playwright/test").Page, email: string) {
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("a cool-off closes betting signals, keeps the tracker and data open, and can't be shortened", async ({ page }) => {
  await signUp(page, `e2e-cooloff-${Date.now()}@edgehub.app`);

  await page.goto("/account");
  const cool = page.getByRole("form", { name: "Cool-off" });
  const start = cool.getByRole("button", { name: "Start cool-off" });
  await cool.getByLabel("How long").selectOption("7d");
  await expect(start).toBeDisabled(); // until the user confirms it can't be ended early
  await cool.getByLabel("I understand this can't be ended early.").check();
  await start.click();
  await expect(page).toHaveURL(/\/break$/);
  await expect(page.getByText(/You're on a cool-off until/)).toBeVisible();

  // closed: pages redirect, APIs refuse
  for (const path of ["/dashboard", "/opportunities", "/markets", "/predictions", "/alerts", "/analyzer"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/break$/);
  }
  const opp = await page.request.get("/api/v1/opportunities");
  expect(opp.status()).toBe(403);
  expect((await opp.json()).code).toBe("ON_BREAK");

  // open: tracker, portfolio, account, learn, export
  for (const path of ["/tracker", "/portfolio", "/account", "/learn"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(new RegExp(`${path}$`));
  }
  const exp = await (await page.request.get("/api/v1/account/export")).json();
  expect(exp.breaks).toHaveLength(1);

  // shorter is refused, longer is allowed
  const shorter = await page.request.post("/api/v1/account/break", { data: { action: "start", kind: "cool_off", duration: "24h", confirm: true } });
  expect(shorter.status()).toBe(409);
  const longer = await page.request.post("/api/v1/account/break", { data: { action: "start", kind: "cool_off", duration: "30d", confirm: true } });
  expect(longer.status()).toBe(200);
  // there is no way to end it: the API has no such action
  expect((await page.request.post("/api/v1/account/break", { data: { action: "end" } })).status()).toBe(400);
});

test("a self-exclusion outlives deleting the account: signing up again with the same email starts excluded", async ({ page }) => {
  const email = `e2e-selfexclude-${Date.now()}@edgehub.app`;
  await signUp(page, email);
  const res = await page.request.post("/api/v1/account/break", { data: { action: "start", kind: "self_exclusion", duration: "6m", confirm: true } });
  expect(res.status()).toBe(200);

  await page.goto("/account");
  await page.getByLabel(/Type .* to confirm/).fill(email);
  await page.getByRole("button", { name: "Delete my account permanently" }).click();
  await expect(page).toHaveURL(/\/$/);

  // sign up again with the same email: the dashboard sends the new account to /break
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/break$/);
  await expect(page.getByText(email)).toBeVisible(); // signed in as the new account
  await expect(page.getByText(/You're self-excluded until/).first()).toBeVisible();
});

test("the shared demo account can't take a break", async ({ page }) => {
  const res = await page.request.post("/api/v1/account/break", { data: { action: "start", kind: "cool_off", duration: "24h", confirm: true } });
  expect(res.status()).toBe(403);
  expect((await res.json()).code).toBe("DEMO_ACCOUNT");
});

test("the session reminder appears after the chosen time and offers a break", async ({ page }) => {
  await signUp(page, `e2e-reminder-${Date.now()}@edgehub.app`);
  await page.goto("/tracker");
  await expect(page.getByRole("status", { name: "Session reminder" })).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("edgehub.sessionStartedAt", String(Date.now() - 61 * 60_000)));
  await page.reload();
  const reminder = page.getByRole("status", { name: "Session reminder" });
  await expect(reminder).toContainText("You've been on EdgeHub for 1 hour 1 min.");
  await expect(reminder.getByRole("link", { name: "Take a break" })).toHaveAttribute("href", "/account#break");
  await reminder.getByRole("button", { name: "Keep going" }).click();
  await expect(reminder).toHaveCount(0);

  // turned off from Account
  await page.goto("/account");
  await page.getByLabel(/Remind me how long/).selectOption("0");
  await page.evaluate(() => sessionStorage.setItem("edgehub.sessionStartedAt", String(Date.now() - 300 * 60_000)));
  await page.goto("/tracker");
  await expect(page.getByRole("status", { name: "Session reminder" })).toHaveCount(0);
});
