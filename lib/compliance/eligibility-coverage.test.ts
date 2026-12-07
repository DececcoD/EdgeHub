/**
 * Coverage (responsible-gambling stage A, audit M15.01): every handler under
 * app/api/v1 checks eligibility right after resolving the session, so a new
 * route can't quietly serve data before the user has confirmed. Reads the
 * route files as text, like lib/security/rate-limit.test.ts.
 *
 * Exempt, on purpose:
 * - account/consent: it is how a user becomes eligible.
 * - account/billing-portal: someone locked out (e.g. after moving to a state
 *   that isn't allowed) must still be able to cancel a subscription.
 * - tracker/export, account/export: and still be able to take their data with them.
 * - account (DELETE): and still be able to delete their account (stage B).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const EXEMPT = ["account/consent/route.ts", "account/billing-portal/route.ts", "tracker/export/route.ts", "account/export/route.ts", "account/route.ts"];
const root = join(process.cwd(), "app/api/v1");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? routeFiles(p) : name === "route.ts" ? [p] : [];
  });
}

describe("coverage: every /api/v1 handler requires eligibility", () => {
  const files = routeFiles(root).map((f) => ({ f, rel: relative(root, f).replace(/\\/g, "/") }));

  it("finds the routes (guards against checking nothing)", () => {
    expect(files.length).toBeGreaterThan(15);
    for (const e of EXEMPT) expect(files.map((x) => x.rel)).toContain(e);
  });

  it("each handler calls requireEligibility(session) and returns its response", () => {
    const missing: string[] = [];
    for (const { f, rel } of files) {
      if (EXEMPT.includes(rel)) continue;
      const src = readFileSync(f, "utf8");
      const bodies = src.split(/^export async function /m).slice(1);
      for (const body of bodies) {
        const name = body.slice(0, body.indexOf("("));
        const guarded = /const ineligible = await requireEligibility\(session\);\s*\n\s*if \(ineligible\) return ineligible;/.test(body);
        // the guard must come straight after the session: nothing in between may touch user data
        const sessionThenGuard = /const session = await getSessionOrDemo\(\);\s*\n\s*const ineligible = await requireEligibility\(session\);/.test(body);
        if (!guarded || !sessionThenGuard) missing.push(`${name} ${rel}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
