export type ConsentKind = "age_jurisdiction" | "terms" | "privacy";
export type ConsentSource = "signup" | "gate";

export interface ConsentInput {
  source: ConsentSource;
  jurisdiction: string;
  minAgeAttested: number | null;
  kinds: { kind: ConsentKind; policyVersion: string }[];
}

export interface ConsentRecord {
  id: string;
  userId: string;
  kind: string;
  source: string;
  policyVersion: string | null;
  jurisdiction: string | null;
  minAgeAttested: number | null;
  consentedAt: string;
}
