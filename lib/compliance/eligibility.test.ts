/**
 * Eligibility rules (responsible-gambling stage A, audit M15.01): settings
 * parsing, and whether a user's recorded consent satisfies the current rules.
 */
import { describe, expect, it } from "vitest";
import {
  ELIGIBILITY_VERSION,
  JURISDICTION_CODES,
  OUTSIDE_US,
  PRIVACY_VERSION,
  TERMS_VERSION,
  ageStatement,
  evaluateConsent,
  jurisdictionAllowed,
  readEligibilityRules,
  stateFromRecords,
  type ConsentState
} from "./eligibility";

const current = (over: Partial<NonNullable<ConsentState["eligibility"]>> = {}): ConsentState => ({
  eligibility: { policyVersion: ELIGIBILITY_VERSION, jurisdiction: "NJ", minAgeAttested: null, ...over },
  termsVersion: TERMS_VERSION,
  privacyVersion: PRIVACY_VERSION
});

describe("settings", () => {
  it("unset means no minimum age and no jurisdiction restriction", () => {
    expect(readEligibilityRules({})).toMatchObject({ minAge: null, allowedJurisdictions: null });
    expect(readEligibilityRules({ ELIGIBILITY_MIN_AGE: " ", ELIGIBILITY_ALLOWED_JURISDICTIONS: "" })).toMatchObject({ minAge: null, allowedJurisdictions: null });
  });

  it("parses a minimum age and a normalized, de-duplicated state list", () => {
    const rules = readEligibilityRules({ ELIGIBILITY_MIN_AGE: "21", ELIGIBILITY_ALLOWED_JURISDICTIONS: "nj, NY,ny ,PA" });
    expect(rules.minAge).toBe(21);
    expect(rules.allowedJurisdictions).toEqual(["NJ", "NY", "PA"]);
  });

  it("a malformed setting is an error, never silently dropped", () => {
    expect(() => readEligibilityRules({ ELIGIBILITY_MIN_AGE: "twenty-one" })).toThrow(/ELIGIBILITY_MIN_AGE/);
    expect(() => readEligibilityRules({ ELIGIBILITY_MIN_AGE: "16" })).toThrow(/18 to 25/);
    expect(() => readEligibilityRules({ ELIGIBILITY_MIN_AGE: "21.5" })).toThrow();
    expect(() => readEligibilityRules({ ELIGIBILITY_ALLOWED_JURISDICTIONS: "NJ,ZZ" })).toThrow(/unknown codes: ZZ/);
  });

  it("covers the 50 states, DC, Puerto Rico and outside the US", () => {
    expect(JURISDICTION_CODES).toHaveLength(53);
    expect(new Set(JURISDICTION_CODES).size).toBe(53);
    expect(JURISDICTION_CODES).toContain(OUTSIDE_US);
  });

  it("age wording follows the setting", () => {
    expect(ageStatement(21)).toBe("I confirm I am at least 21 years old.");
    expect(ageStatement(null)).toMatch(/applicable age requirement where I live/);
  });
});

describe("evaluateConsent", () => {
  const open = readEligibilityRules({});
  const strict = readEligibilityRules({ ELIGIBILITY_MIN_AGE: "21", ELIGIBILITY_ALLOWED_JURISDICTIONS: "NJ,NY" });

  it("no record, or a partial one, is not eligible", () => {
    expect(evaluateConsent(open, { eligibility: null, termsVersion: null, privacyVersion: null })).toEqual({ ok: false, reason: "missing" });
    expect(evaluateConsent(open, { ...current(), privacyVersion: null })).toEqual({ ok: false, reason: "missing" });
  });

  it("a current record is eligible", () => {
    expect(evaluateConsent(open, current())).toEqual({ ok: true });
    expect(evaluateConsent(strict, current({ minAgeAttested: 21 }))).toEqual({ ok: true });
  });

  it("an older policy version must be confirmed again", () => {
    expect(evaluateConsent(open, { ...current(), termsVersion: "0.9" })).toMatchObject({ reason: "outdated" });
    expect(evaluateConsent(open, current({ policyVersion: "0" }))).toMatchObject({ reason: "outdated" });
  });

  it("a minimum age set or raised after the user confirmed must be confirmed again", () => {
    expect(evaluateConsent(strict, current({ minAgeAttested: null }))).toMatchObject({ reason: "age_rule_changed" });
    expect(evaluateConsent(readEligibilityRules({ ELIGIBILITY_MIN_AGE: "21" }), current({ minAgeAttested: 18 }))).toMatchObject({ reason: "age_rule_changed" });
  });

  it("a state outside the configured list is refused, including after the list changes", () => {
    expect(evaluateConsent(strict, current({ jurisdiction: "TX", minAgeAttested: 21 }))).toEqual({ ok: false, reason: "jurisdiction_not_allowed", jurisdiction: "TX" });
    expect(jurisdictionAllowed(strict, null)).toBe(false);
    expect(jurisdictionAllowed(open, null)).toBe(true);
  });
});

describe("stateFromRecords", () => {
  it("the newest record of each kind decides", () => {
    const state = stateFromRecords([
      { kind: "age_jurisdiction", policyVersion: "1", jurisdiction: "NY", minAgeAttested: 21 },
      { kind: "terms", policyVersion: "1.0", jurisdiction: null, minAgeAttested: null },
      { kind: "age_jurisdiction", policyVersion: "1", jurisdiction: "NJ", minAgeAttested: null },
      { kind: "marketing_email", policyVersion: null, jurisdiction: null, minAgeAttested: null }
    ]);
    expect(state).toEqual({ eligibility: { policyVersion: "1", jurisdiction: "NY", minAgeAttested: 21 }, termsVersion: "1.0", privacyVersion: null });
  });
});
