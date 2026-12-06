/**
 * Deployment safety (sprint stage 5, audit §7 #11): every signed-in page
 * must be in middleware.ts's protected-route list, or in Clerk mode a
 * signed-out visitor reaches getSessionOrDemo() and gets a server error
 * instead of a sign-in redirect (what happened with /predictions). Reads
 * middleware.ts as text so the test doesn't load Clerk.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const middlewareSource = readFileSync(join(root, "middleware.ts"), "utf8");
const listSource = middlewareSource.match(/const PROTECTED_ROUTE_PATTERNS = \[([\s\S]*?)\];/)?.[1] ?? "";
const patterns = [...listSource.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

describe("middleware protected routes", () => {
  it("parses the list (guards against this test silently checking nothing)", () => {
    expect(patterns.length).toBeGreaterThan(5);
    expect(middlewareSource).toContain("createRouteMatcher(PROTECTED_ROUTE_PATTERNS)");
  });

  it("covers every top-level page under app/(app)", () => {
    const sections = readdirSync(join(root, "app/(app)"), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => `/${d.name}`);
    const uncovered = sections.filter((s) => !patterns.includes(`${s}(.*)`));
    expect(sections).toContain("/predictions");
    expect(uncovered).toEqual([]);
  });

  it("covers the account-scoped API", () => {
    expect(patterns).toContain("/api/v1(.*)");
  });
});
