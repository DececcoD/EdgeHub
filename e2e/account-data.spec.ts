import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * Responsible-gambling stage B (audit M15.03, §7 #8): a free full export and
 * self-service account deletion, also reachable from the eligibility gate.
 * Mock auth, mock data (playwright.config.ts).
 */

async function signUp(page: import("@playwright/test").Page, email: string) {
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("a free-plan user downloads all their data, then deletes their account", async ({ page }) => {
  const email = `e2e-delete-${Date.now()}@edgehub.app`;
  await signUp(page, email);

  // something to export
  const bet = await page.request.post("/api/v1/tracker", {
    data: { eventId: "evt_e2e", eventLabel: "E2E Test A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", oddsAmerican: -110, stakeAmount: 10, notes: "export me" }
  });
  expect(bet.status()).toBe(201);

  await page.goto("/account");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download my data" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^edgehub-account-export-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(await (await import("node:fs/promises")).readFile((await download.path())!, "utf8"));
  expect(exported.user.email).toBe(email);
  expect(exported.plan).toBe("free"); // not paywalled
  expect(exported.trackedBets[0].notes).toBe("export me");
  expect(exported.consents.length).toBe(3);

  // the button stays disabled until the email is typed exactly
  const del = page.getByRole("button", { name: "Delete my account permanently" });
  await expect(del).toBeDisabled();
  await page.getByLabel(/Type .* to confirm/).fill("wrong@example.com");
  await expect(del).toBeDisabled();
  await page.getByLabel(/Type .* to confirm/).fill(email);
  await del.click();
  await expect(page).toHaveURL(/\/$/);

  // signed out, and the account is gone: logging in with it fails
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText(/No account found for that email/)).toBeVisible();
});

test("the shared demo account can't be deleted", async ({ page }) => {
  const res = await page.request.delete("/api/v1/account", { data: { confirmEmail: "demo@edgehub.app" } });
  expect(res.status()).toBe(400);
  expect((await res.json()).code).toBe("DEMO_ACCOUNT");
  await page.goto("/account");
  await expect(page.getByText("The shared demo account can't be deleted.")).toBeVisible();
});

test("a user stuck at the eligibility gate can still export and delete", async ({ page }) => {
  const email = `e2e-gate-delete-${Date.now()}@edgehub.app`;
  expect((await page.request.post("/api/auth/signup", { data: { email } })).status()).toBe(201); // no confirmation on record
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/eligibility$/);
  await expect(page.getByRole("link", { name: "Download my data" })).toBeVisible();
  expect((await page.request.get("/api/v1/account/export")).status()).toBe(200);

  await page.getByLabel(/Type .* to confirm/).fill(email);
  await page.getByRole("button", { name: "Delete my account permanently" }).click();
  await expect(page).toHaveURL(/\/$/);
  const login = await page.request.post("/api/auth/login", { data: { email } });
  expect(login.status()).toBe(404);
});
