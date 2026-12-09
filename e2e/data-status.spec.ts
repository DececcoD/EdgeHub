import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * The data-status banner (audit M09.03). Demo data is generated fresh on each
 * request and simulates no outage, so the banner must stay out of the way and
 * every page still render. Its warning states are covered by unit and
 * integration tests and, against live data, by `npm run test:real`.
 */
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.43" } }); // own signup rate-limit bucket

test("no data-status banner when demo prices are fresh; pages render with the layout's check in place", async ({ page }) => {
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(`e2e-status-${Date.now()}@edgehub.app`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  for (const path of ["/dashboard", "/markets", "/opportunities", "/tracker"]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("status", { name: "Data status" })).toHaveCount(0);
  }
});
