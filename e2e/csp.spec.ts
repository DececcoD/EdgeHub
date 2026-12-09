import { test, expect } from "@playwright/test";

/**
 * Content-Security-Policy with a per-request nonce (audit §7 #12): no page may
 * run an inline script that doesn't carry this request's nonce. The smoke spec
 * already fails on any console error, which includes CSP violations; this
 * checks the mechanism directly. The ten pages that used to be pre-built at
 * build time come first: they're the ones a nonce broke before.
 */
const PAGES = ["/", "/login", "/pricing", "/calculator", "/faq", "/methodology", "/privacy", "/terms", "/responsible-use", "/signup", "/no-such-page"];

const nonceOf = (csp: string) => /script-src [^;]*'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];

for (const path of PAGES) {
  test(`CSP nonce on ${path}: every script carries this response's nonce; none inline without it`, async ({ request }) => {
    const res = await request.get(path);
    const csp = res.headers()["content-security-policy"] ?? "";
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src ")) ?? "";
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    const nonce = nonceOf(csp);
    expect(nonce, csp).toBeTruthy();
    const html = await res.text();
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`)), "scripts without the nonce").toEqual([]);
    // a fresh nonce on the next request
    expect(nonceOf((await request.get(path)).headers()["content-security-policy"] ?? "")).not.toBe(nonce);
  });
}

test("in a real browser, the formerly pre-built pages boot with no CSP violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) violations.push(msg.text());
  });
  for (const path of ["/", "/login", "/pricing", "/calculator"]) {
    await page.goto(path);
    // Next's client sets window.next once its scripts have run: proof they weren't blocked
    await page.waitForFunction(() => Boolean((window as unknown as { next?: { version?: string } }).next?.version));
  }
  expect(violations).toEqual([]);
});
