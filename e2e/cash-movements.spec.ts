import { test, expect } from "@playwright/test";
import { completeEligibilityStep } from "./helpers";

/**
 * Deposits, withdrawals and fees (audit M12.04): recorded from Portfolio,
 * kept apart from the betting result, reversed rather than edited.
 * Mock auth, mock data (playwright.config.ts).
 */
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.41" } }); // own signup rate-limit bucket

test("record a deposit, a withdrawal and a fee; reverse a mistake; the betting result is unchanged", async ({ page }) => {
  await page.goto("/signup");
  await completeEligibilityStep(page);
  await page.getByLabel("Email").fill(`e2e-cash-${Date.now()}@edgehub.app`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/portfolio");
  const form = page.getByRole("form", { name: "Record a deposit, withdrawal or fee" });
  const panel = form.locator("xpath=..");
  const betting = panel.getByText("Betting result, all time").locator("xpath=..");
  const before = await betting.innerText();

  async function record(type: string, amount: string, book?: string) {
    await form.getByLabel("Type").selectOption(type);
    await form.getByLabel("Amount ($)").fill(amount);
    if (book) await form.getByLabel("Sportsbook (optional)").selectOption(book);
    await form.getByRole("button", { name: "Record" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved.");
    await expect(form.getByLabel("Amount ($)")).toHaveValue("");
  }
  await record("deposit", "500", "draftkings");
  await record("withdrawal", "120.25");
  await record("fee", "3");

  await expect(panel.getByText("Deposited").locator("xpath=..")).toContainText("$500.00");
  await expect(panel.getByText("Withdrawn").locator("xpath=..")).toContainText("$120.25");
  await expect(panel.getByText("Fees", { exact: true }).locator("xpath=..")).toContainText("$3.00");
  expect(await betting.innerText()).toBe(before); // money moved, but no win or loss

  // the fee was a mistake: reverse it (the newest row is first)
  const feeRow = panel.getByRole("row").filter({ hasText: "Fee" }).first();
  await feeRow.getByRole("button", { name: "Reverse" }).click();
  await expect(panel.getByRole("row").filter({ hasText: "Fee (reversal)" })).toContainText("+$3.00");
  await expect(panel.getByRole("row").filter({ hasText: "Reversed" })).toHaveCount(1);
  await expect(panel.getByText("Fees", { exact: true }).locator("xpath=..")).toContainText("$0.00");

  // the API refuses a second reversal and a zero amount
  const list = await (await page.request.get("/api/v1/tracker/cash")).json();
  const fee = list.data.entries.find((e: { type: string; reversesId: string | null; amount: number }) => e.type === "fee" && !e.reversesId);
  const again = await page.request.post("/api/v1/tracker/cash", { data: { action: "reverse", entryId: fee.id } });
  expect(again.status()).toBe(409);
  const zero = await page.request.post("/api/v1/tracker/cash", { data: { action: "add", type: "deposit", amount: 0 } });
  expect(zero.status()).toBe(400);
  expect(list.data.summary).toEqual({ deposited: 500, withdrawn: 120.25, fees: 0, netDeposited: 379.75 });
});
