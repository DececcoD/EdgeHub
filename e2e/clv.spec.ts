import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * CLV on the Tracker: a closing price shows as CLV with where it came from;
 * a bet not yet checked says when it will be. Mock auth, mock data: capture
 * itself needs real odds snapshots (lib/db/clv.integration.test.ts, test:real).
 */
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.42" } }); // own signup rate-limit bucket

test("the Tracker shows CLV and its source, or when it will be checked", async ({ page }) => {
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(`e2e-clv-${Date.now()}@edgehub.app`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const bet = (label: string) =>
    page.request.post("/api/v1/tracker", { data: { eventId: `evt_e2e_clv_${label}`, eventLabel: `CLV ${label} @ Home`, leagueKey: "nba", marketType: "moneyline", selectionLabel: label, sportsbookKey: "fanduel", oddsAmerican: 120, stakeAmount: 5 } });
  const priced = await (await bet("Priced")).json();
  await bet("Waiting");
  // placed at +120 (2.20), closed at 2.00: +10.00% CLV
  expect((await page.request.patch(`/api/v1/tracker/${priced.data.id}`, { data: { status: "won", closingDecimalOdds: 2 } })).status()).toBe(200);

  await page.goto("/tracker");
  await expect(page.getByRole("columnheader", { name: "CLV" })).toBeVisible();
  const pricedRow = page.getByRole("row").filter({ hasText: "CLV Priced @ Home" });
  await expect(pricedRow).toContainText("+10.00%");
  await expect(pricedRow).toContainText("Closed +100, entered by you");
  await expect(page.getByRole("row").filter({ hasText: "CLV Waiting @ Home" })).toContainText("Checked after the game starts");
});
