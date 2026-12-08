import { test, expect } from "@playwright/test";

/**
 * Spread/total bets record the line they were placed at, so they can settle
 * themselves from the final score (lib/tracker/bet-line.ts). The settlement
 * rules and the full auto-settle flow are covered in lib/tracker/*.test.ts;
 * this checks the line is captured from the Analyzer and the manual form.
 * Mock auth, mock data, shared demo account (playwright.config.ts).
 */

test("tracking a spread from the Analyzer stores the outcome's own side and line", async ({ page }) => {
  const opps = (await (await page.request.get("/api/v1/opportunities?market=spread")).json()).data as {
    outcomeId: string;
    outcomeLabel: string;
    point: number;
    event: { home: { name: string }; away: { name: string } };
  }[];
  test.skip(opps.length === 0, "no spread opportunity in today's mock data");
  const opp = opps[0]!;

  await page.goto(`/analyzer/${opp.outcomeId}`);
  await page.getByRole("button", { name: "Track this bet" }).click();
  await page.getByRole("button", { name: "Confirm record" }).click();
  await expect(page.getByText("Saved to your tracker.")).toBeVisible();

  const bets = (await (await page.request.get("/api/v1/tracker")).json()).data as { selectionLabel: string; side: string; line: number; marketType: string }[];
  const bet = bets.find((b) => b.selectionLabel === opp.outcomeLabel && b.marketType === "spread")!;
  const side = opp.outcomeLabel.startsWith(opp.event.home.name) ? "home" : "away";
  expect(bet).toMatchObject({ side, line: opp.point });
});

test("the manual form records an optional side and line for a total, and explains a bad combination", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Add a bet manually" }).click();
  const form = page.locator("form").filter({ hasText: "Save bet" });
  await form.getByLabel("Event").fill("E2E Line A @ E2E Line B");
  await form.getByLabel("Market").selectOption("total");
  await form.getByLabel("Selection").fill("Over 47.5");
  await form.getByLabel("Over or under (optional)").selectOption("over");
  await form.getByLabel(/Total, e\.g\. 47\.5/).fill("47.5");
  await form.getByRole("button", { name: "Save bet" }).click();
  await expect(form).toHaveCount(0);

  const bets = (await (await page.request.get("/api/v1/tracker")).json()).data as { eventLabel: string; side: string; line: number }[];
  expect(bets.find((b) => b.eventLabel === "E2E Line A @ E2E Line B")).toMatchObject({ side: "over", line: 47.5 });

  // a side without its line is refused with a reason, through the API and in the form
  const bad = await page.request.post("/api/v1/tracker", {
    data: { eventId: "manual_bad", eventLabel: "E2E Line A @ E2E Line B", leagueKey: "nfl", marketType: "spread", selectionLabel: "E2E Line A", sportsbookKey: "fanduel", oddsAmerican: -110, stakeAmount: 5, side: "away" }
  });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).message).toBe("A spread bet with a side also needs its line.");
  await page.getByRole("button", { name: "Add a bet manually" }).click();
  await form.getByLabel("Event").fill("E2E Line A @ E2E Line B");
  await form.getByLabel("Market").selectOption("spread");
  await form.getByLabel("Selection").fill("E2E Line A");
  await form.getByLabel("Team (optional)").selectOption("away");
  await form.getByRole("button", { name: "Save bet" }).click();
  await expect(form.getByText("A spread bet with a side also needs its line.")).toBeVisible();
});
