import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * Responsible-gambling stage C (audit M15.02): self-set limits warn and are
 * recorded, never block; loosening waits 24 hours; wagered and lost are shown.
 * Mock auth, mock data (playwright.config.ts).
 */
test("a weekly spending limit warns when reached, without blocking the bet", async ({ page }) => {
  const email = `e2e-limits-${Date.now()}@edgehub.app`;
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // set it from the Account page (free plan: limits are not paywalled)
  await page.goto("/account");
  const weekly = page.getByLabel("Weekly spending limit");
  await weekly.fill("20");
  await weekly.locator("xpath=ancestor::form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. In effect now.")).toBeVisible();

  // a $25 bet is still logged, with a warning
  const res = await page.request.post("/api/v1/tracker", {
    data: { eventId: "evt_e2e_limits", eventLabel: "E2E Test A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", oddsAmerican: 100, stakeAmount: 25 }
  });
  expect(res.status()).toBe(201);
  const json = await res.json();
  expect(json.data.id).toBeTruthy();
  expect(json.limitWarnings).toEqual(["You've reached your weekly spending limit: $25.00 staked in the last 7 days (limit $20.00)."]);

  // the warning shows on the tracker, with what the limit can't do and where to get help
  await page.goto("/tracker");
  const banner = page.getByRole("status", { name: "Your limits" });
  await expect(banner).toContainText("weekly spending limit");
  await expect(banner).toContainText("EdgeHub can't stop bets at a sportsbook");
  await expect(banner).toContainText("1-800-522-4700");

  // raising it waits 24 hours, so the warning stays for now
  await page.goto("/account");
  await expect(page.getByText(/\$25\.00 staked in the last 7 days of \$20\.00 \(limit reached\)/)).toBeVisible();
  await page.getByLabel("Weekly spending limit").fill("100");
  await page.getByLabel("Weekly spending limit").locator("xpath=ancestor::form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. This change takes effect in 24 hours.")).toBeVisible();
  await expect(page.getByText(/Change to \$100\.00 takes effect .* Until then, \$20\.00 applies\./)).toBeVisible();
  await page.goto("/tracker");
  await expect(page.getByRole("status", { name: "Your limits" })).toBeVisible();

  // the limit is recorded and exported
  const limits = await (await page.request.get("/api/v1/account/limits")).json();
  expect(limits.data.events[0]).toMatchObject({ kind: "stake", period: "week", limitAmount: 20, observedAmount: 25, trigger: "bet_logged" });

  // amount wagered is shown outright on Portfolio (audit M12.02)
  await page.goto("/portfolio");
  const table = page.getByRole("table");
  await expect(table.getByRole("row", { name: /Last 7 days/ })).toContainText("$25.00");
});

test("limit validation: no zero, negative or fractional-cent limits", async ({ page }) => {
  for (const amount of [0, -5, 10.005]) {
    const r = await page.request.put("/api/v1/account/limits", { data: { kind: "loss", period: "week", amount } });
    expect(r.status(), String(amount)).toBe(400);
  }
});
