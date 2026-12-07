/**
 * Eligibility rules and policy versions (responsible-gambling stage A,
 * audit M15.01, §7 #7). Pure: no I/O, safe to import from client components.
 *
 * The minimum age and the allowed jurisdictions are SETTINGS, not values
 * written here: they are counsel's call (audit open decision 7). Both start
 * unset, which means "no restriction configured" - the user still has to
 * declare a state and confirm they meet the age requirement where they live,
 * and that confirmation is now recorded on the server.
 *
 *   ELIGIBILITY_MIN_AGE                e.g. "21"; empty = not configured
 *   ELIGIBILITY_ALLOWED_JURISDICTIONS  e.g. "NJ,NY,PA"; empty = no restriction
 *
 * Bumping a version below makes every user confirm again at their next visit.
 */

export const TERMS_VERSION = "1.0";
export const PRIVACY_VERSION = "1.0";
/** The wording of the age/jurisdiction confirmation. */
export const ELIGIBILITY_VERSION = "1";

export const OUTSIDE_US = "INTL";

export const JURISDICTIONS: readonly { code: string; name: string }[] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"],
  ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"],
  ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"],
  ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"],
  ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["PR", "Puerto Rico"],
  ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"],
  ["WI", "Wisconsin"], ["WY", "Wyoming"], [OUTSIDE_US, "Outside the United States"]
].map(([code, name]) => ({ code: code!, name: name! }));

export const JURISDICTION_CODES = JURISDICTIONS.map((j) => j.code) as [string, ...string[]];

export function jurisdictionName(code: string | null | undefined): string {
  return JURISDICTIONS.find((j) => j.code === code)?.name ?? "your location";
}

/** What the confirmation form needs; passed from server to client components. */
export interface EligibilityRules {
  minAge: number | null;
  /** null = no restriction configured. */
  allowedJurisdictions: string[] | null;
  termsVersion: string;
  privacyVersion: string;
  eligibilityVersion: string;
}

/**
 * Reads the settings. A malformed value throws rather than being ignored:
 * silently dropping an age or jurisdiction rule would be the unsafe failure.
 */
export function readEligibilityRules(env: Record<string, string | undefined> = process.env): EligibilityRules {
  const rawAge = (env.ELIGIBILITY_MIN_AGE ?? "").trim();
  let minAge: number | null = null;
  if (rawAge) {
    minAge = Number(rawAge);
    if (!Number.isInteger(minAge) || minAge < 18 || minAge > 25) {
      throw new Error(`ELIGIBILITY_MIN_AGE must be a whole number from 18 to 25 (got "${rawAge}").`);
    }
  }

  const rawList = (env.ELIGIBILITY_ALLOWED_JURISDICTIONS ?? "").trim();
  let allowedJurisdictions: string[] | null = null;
  if (rawList) {
    allowedJurisdictions = [...new Set(rawList.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean))];
    const unknown = allowedJurisdictions.filter((c) => !JURISDICTION_CODES.includes(c));
    if (unknown.length) throw new Error(`ELIGIBILITY_ALLOWED_JURISDICTIONS has unknown codes: ${unknown.join(", ")}.`);
  }

  return { minAge, allowedJurisdictions, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, eligibilityVersion: ELIGIBILITY_VERSION };
}

export function jurisdictionAllowed(rules: EligibilityRules, code: string | null | undefined): boolean {
  if (!rules.allowedJurisdictions) return true;
  return Boolean(code) && rules.allowedJurisdictions.includes(code!);
}

export function ageStatement(minAge: number | null): string {
  return minAge
    ? `I confirm I am at least ${minAge} years old.`
    : "I confirm I meet the applicable age requirement where I live.";
}

/** The parts of a user's latest consent records that decide whether they are current. */
export interface ConsentState {
  eligibility: { policyVersion: string | null; jurisdiction: string | null; minAgeAttested: number | null } | null;
  termsVersion: string | null;
  privacyVersion: string | null;
}

export function stateFromRecords(newestFirst: { kind: string; policyVersion: string | null; jurisdiction: string | null; minAgeAttested: number | null }[]): ConsentState {
  const latest = (kind: string) => newestFirst.find((r) => r.kind === kind) ?? null;
  const e = latest("age_jurisdiction");
  return {
    eligibility: e ? { policyVersion: e.policyVersion, jurisdiction: e.jurisdiction, minAgeAttested: e.minAgeAttested } : null,
    termsVersion: latest("terms")?.policyVersion ?? null,
    privacyVersion: latest("privacy")?.policyVersion ?? null
  };
}

export type EligibilityVerdict =
  | { ok: true }
  | { ok: false; reason: "missing" | "outdated" | "age_rule_changed" | "jurisdiction_not_allowed"; jurisdiction?: string | null };

/**
 * Whether a user's recorded consent satisfies the CURRENT rules. Re-checked on
 * every request, so tightening a rule (a higher minimum age, a shorter state
 * list) or bumping a policy version takes effect at the user's next request.
 */
export function evaluateConsent(rules: EligibilityRules, state: ConsentState): EligibilityVerdict {
  const e = state.eligibility;
  if (!e || !state.termsVersion || !state.privacyVersion) return { ok: false, reason: "missing" };
  if (e.policyVersion !== rules.eligibilityVersion || state.termsVersion !== rules.termsVersion || state.privacyVersion !== rules.privacyVersion) {
    return { ok: false, reason: "outdated" };
  }
  if (rules.minAge && (e.minAgeAttested ?? 0) < rules.minAge) return { ok: false, reason: "age_rule_changed" };
  if (!jurisdictionAllowed(rules, e.jurisdiction)) return { ok: false, reason: "jurisdiction_not_allowed", jurisdiction: e.jurisdiction };
  return { ok: true };
}
