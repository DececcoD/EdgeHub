import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * Responsible-gambling stage A (audit M15.01, §7 #7): the age/jurisdiction
 * confirmation is recorded on the server, and nothing signed-in is served
 * without it. Mock auth, mock data (playwright.config.ts).
 */

test("sign-up cannot continue without a state and both confirmations, and the answer is saved on the server", async ({ page }) => {
  const email = `e2e-consent-${Date.now()}@edgehub.app`;
  await page.goto("/signup");

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("Choose where you live.");
  await page.getByLabel("Where do you live?").selectOption({ label: "Pennsylvania" });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(/Confirm the age requirement/);
  await page.getByLabel(/I confirm I meet the applicable age requirement/).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(/Agree to the Terms and Privacy Policy/);
  await expect(page.getByText("Create your account")).not.toBeVisible();

  await completeEligibilityStep(page, "Pennsylvania");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const res = await page.request.get("/api/v1/account/consent");
  const json = await res.json();
  expect(json.data.eligible).toBe(true);
  const kinds = json.data.history.map((r: { kind: string }) => r.kind).sort();
  expect(kinds).toEqual(["age_jurisdiction", "privacy", "terms"]);
  expect(json.data.history.find((r: { kind: string }) => r.kind === "age_jurisdiction")).toMatchObject({ jurisdiction: "PA", source: "signup" });
});

test("an account with no confirmation on record is sent to the gate, and the API refuses it", async ({ page }) => {
  // Created straight through the API, skipping the sign-up form - like an account from before this check existed.
  const email = `e2e-gate-${Date.now()}@edgehub.app`;
  const created = await page.request.post("/api/auth/signup", { data: { email } });
  expect(created.status()).toBe(201);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/eligibility$/);
  await expect(page.getByText("Confirm eligibility")).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  for (const path of ["/api/v1/tracker", "/api/v1/opportunities", "/api/v1/alerts"]) {
    const r = await page.request.get(path);
    expect(r.status(), path).toBe(403);
    expect((await r.json()).code).toBe("ELIGIBILITY_REQUIRED");
  }
  // the tracker export is not behind the gate, so a locked-out user can still take their data
  // (on the free plan it is still refused for plan reasons - a full, free export is stage B)
  const exp = await page.request.get("/api/v1/tracker/export");
  expect(exp.status() === 200 || (await exp.json()).code === "EXPORT_NOT_AVAILABLE").toBe(true);

  // a bad request is a validation error and records nothing
  const bad = await page.request.post("/api/v1/account/consent", { data: { jurisdiction: "NJ", ageConfirmed: false, termsAccepted: true } });
  expect(bad.status()).toBe(400);

  await page.getByLabel("Where do you live?").selectOption({ label: "Outside the United States" });
  await page.getByLabel(/I confirm I meet the applicable age requirement/).check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect((await page.request.get("/api/v1/tracker")).status()).toBe(200);

  // once eligible, the gate sends you on
  await page.goto("/eligibility");
  await expect(page).toHaveURL(/\/dashboard$/);
});
