/**
 * Coverage (responsible-gambling stage D, audit M15.04): betting-signal pages
 * and API handlers are closed during a break. Reads the files as text, like
 * lib/compliance/eligibility-coverage.test.ts. Any page or route that reads
 * odds or opportunities (imports lib/data-source) must be guarded or listed
 * here as exempt with a reason, so a new one can't slip through.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const GUARDED_ROUTES: Record<string, string[]> = {
  "opportunities/route.ts": ["GET"],
  "outcomes/[outcomeId]/explain/route.ts": ["POST"],
  "stream/route.ts": ["GET"],
  "alerts/route.ts": ["POST"], // creating alerts; listing, pausing and deleting stay open
  "watchlist/route.ts": ["POST"],
  "account/checkout/route.ts": ["POST"] // no upgrades sold during a break
};
const ROUTE_EXEMPT: Record<string, string> = {
  "account/bankroll/route.ts": "mentions lib/data-source in a comment only",
  "simulate-tick/route.ts": "dev tool that moves the mock market; returns no signals"
};
const GUARDED_PAGES = ["dashboard", "opportunities", "markets", "analyzer", "analyzer/[outcomeId]", "predictions", "alerts"];
const PAGE_EXEMPT: Record<string, string> = { admin: "admin only" };

const files = (dir: string, name: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p, name) : f === name ? [p] : [];
  });
const apiRoot = join(process.cwd(), "app/api/v1");
const appRoot = join(process.cwd(), "app/(app)");
const rel = (root: string, f: string) => relative(root, f).replace(/\\/g, "/");

describe("coverage: betting signals are closed during a break", () => {
  it("each guarded API handler checks for a break right after eligibility", () => {
    for (const [file, methods] of Object.entries(GUARDED_ROUTES)) {
      const src = readFileSync(join(apiRoot, file), "utf8");
      for (const m of methods) {
        const body = src.slice(src.indexOf(`export async function ${m}(`)).split(/\nexport async function /)[0]!;
        expect(body, `${file} ${m}`).toMatch(/if \(ineligible\) return ineligible;\s*\n\s*const onBreak = await requireNoBreak\(session\);[^\n]*\n\s*if \(onBreak\) return onBreak;/);
      }
    }
  });

  it("each guarded page redirects during a break", () => {
    for (const p of GUARDED_PAGES) expect(readFileSync(join(appRoot, p, "page.tsx"), "utf8"), p).toContain("await redirectIfOnBreak(session);");
  });

  it("every page or route reading odds or opportunities is guarded or deliberately exempt", () => {
    const pages = files(appRoot, "page.tsx").filter((f) => readFileSync(f, "utf8").includes("lib/data-source"));
    for (const f of pages) {
      const p = rel(appRoot, f).replace(/\/?page\.tsx$/, "");
      expect(GUARDED_PAGES.includes(p) || p in PAGE_EXEMPT, p).toBe(true);
    }
    const routes = files(apiRoot, "route.ts").filter((f) => readFileSync(f, "utf8").includes("data-source"));
    for (const f of routes) {
      const r = rel(apiRoot, f);
      expect(r in GUARDED_ROUTES || r in ROUTE_EXEMPT, r).toBe(true);
    }
  });
});
