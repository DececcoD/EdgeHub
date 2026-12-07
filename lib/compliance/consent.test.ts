/**
 * The consent seam (responsible-gambling stage A, audit M15.01, §7 #7), in
 * mock data mode (memory store): recording, the API guard, and refusals.
 * The Postgres store is covered by lib/db/consent.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consentStore, getEligibility, listConsents, recordConsent, requireEligibility } from "./consent";
import { createUser, ensureDemoUser } from "../auth/user-store";
import type { MockSession } from "../types";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.USE_MOCK_DATA;
  delete process.env.AUTH_PROVIDER;
  delete process.env.ELIGIBILITY_MIN_AGE;
  delete process.env.ELIGIBILITY_ALLOWED_JURISDICTIONS;
});
afterEach(() => {
  process.env = { ...env };
});

let n = 0;
function newSession(): MockSession {
  const u = createUser(`consent-test-${++n}-${Date.now()}@example.com`);
  return { userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences };
}

describe("store selection", () => {
  it("memory in the mock prototype; Postgres for real data or real auth", () => {
    expect(consentStore()).toBe("memory");
    process.env.USE_MOCK_DATA = "false";
    expect(consentStore()).toBe("postgres");
    process.env.USE_MOCK_DATA = "true";
    process.env.AUTH_PROVIDER = "clerk";
    expect(consentStore()).toBe("postgres");
  });
});

describe("memory store", () => {
  it("the shared demo fixture counts as confirmed, so the prototype stays browsable", async () => {
    const d = ensureDemoUser();
    const demo = { userId: d.userId, email: d.email, plan: d.plan, role: d.role, preferences: d.preferences };
    expect(await getEligibility(demo)).toEqual({ ok: true });
    expect(await requireEligibility(demo)).toBeNull();
  });

  it("a new account is refused by the API guard with 403 ELIGIBILITY_REQUIRED until it confirms", async () => {
    const s = newSession();
    expect(await getEligibility(s)).toEqual({ ok: false, reason: "missing" });
    const res = (await requireEligibility(s))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "ELIGIBILITY_REQUIRED", details: { reason: "missing" } });

    const result = await recordConsent(s, { jurisdiction: "NJ", source: "signup" });
    expect(result.ok).toBe(true);
    expect(await requireEligibility(s)).toBeNull();
    const history = await listConsents(s);
    expect(history.map((r) => r.kind).sort()).toEqual(["age_jurisdiction", "privacy", "terms"]);
    expect(history.find((r) => r.kind === "age_jurisdiction")).toMatchObject({ jurisdiction: "NJ", source: "signup", minAgeAttested: null, policyVersion: "1" });
  });

  it("records the configured minimum age the user attested to", async () => {
    process.env.ELIGIBILITY_MIN_AGE = "21";
    const s = newSession();
    await recordConsent(s, { jurisdiction: "NY", source: "gate" });
    expect((await listConsents(s)).find((r) => r.kind === "age_jurisdiction")?.minAgeAttested).toBe(21);
    expect(await getEligibility(s)).toEqual({ ok: true });
  });

  it("refuses a state outside the configured list and records nothing", async () => {
    process.env.ELIGIBILITY_ALLOWED_JURISDICTIONS = "NJ,NY";
    const s = newSession();
    expect(await recordConsent(s, { jurisdiction: "TX", source: "signup" })).toMatchObject({ ok: false, code: "JURISDICTION_NOT_ELIGIBLE" });
    expect(await listConsents(s)).toEqual([]);
  });

  it("tightening a rule later locks the user out at the next request (data kept)", async () => {
    const s = newSession();
    await recordConsent(s, { jurisdiction: "TX", source: "signup" });
    expect(await getEligibility(s)).toEqual({ ok: true });
    process.env.ELIGIBILITY_ALLOWED_JURISDICTIONS = "NJ";
    expect(await getEligibility(s)).toEqual({ ok: false, reason: "jurisdiction_not_allowed", jurisdiction: "TX" });
    expect((await listConsents(s)).length).toBe(3);
    // moving and confirming again restores access; the earlier record is kept
    await recordConsent(s, { jurisdiction: "NJ", source: "gate" });
    expect(await getEligibility(s)).toEqual({ ok: true });
    expect((await listConsents(s)).length).toBe(6);
  });
});
