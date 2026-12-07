"use client";

/**
 * The age/jurisdiction and policy confirmation (responsible-gambling stage A,
 * audit M15.01). Used by both sign-up flows (before the account exists, so
 * it only collects the answer and the flow records it once the account is
 * created) and by the /eligibility gate (records it straight away).
 * The server re-checks everything: this form is for the user, not the rule.
 */
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { ageStatement, JURISDICTIONS, jurisdictionAllowed, jurisdictionName, type EligibilityRules } from "@/lib/compliance/eligibility";

export interface EligibilityAnswer {
  jurisdiction: string;
  ageConfirmed: true;
  termsAccepted: true;
}

export function EligibilityForm({
  rules,
  submitLabel = "Continue",
  busy = false,
  onSubmit
}: {
  rules: EligibilityRules;
  submitLabel?: string;
  busy?: boolean;
  onSubmit: (answer: EligibilityAnswer) => void | Promise<void>;
}) {
  const [jurisdiction, setJurisdiction] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex flex-col gap-3 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        if (!jurisdiction) return setError("Choose where you live.");
        if (!jurisdictionAllowed(rules, jurisdiction)) return setError(`EdgeHub isn't available in ${jurisdictionName(jurisdiction)} yet.`);
        if (!ageConfirmed) return setError("Confirm the age requirement to continue.");
        if (!termsAccepted) return setError("Agree to the Terms and Privacy Policy to continue.");
        await onSubmit({ jurisdiction, ageConfirmed: true, termsAccepted: true });
      }}
    >
      <p className="text-paper-muted dark:text-ink-muted">
        EdgeHub is market-intelligence and tracking software, not a sportsbook. Tell us where you live and confirm
        you meet the age requirement there. Your answer is saved with your account.
      </p>
      <label className="text-xs font-medium">
        Where do you live?
        <select
          className="mt-0.5 block w-full rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900"
          value={jurisdiction}
          onChange={(e) => setJurisdiction(e.target.value)}
        >
          <option value="">Choose...</option>
          {JURISDICTIONS.map((j) => (
            <option key={j.code} value={j.code}>
              {j.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} />
        <span>{ageStatement(rules.minAge)}</span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} />
        <span>
          I agree to the{" "}
          <Link href="/terms" target="_blank" className="underline">
            Terms (v{rules.termsVersion})
          </Link>{" "}
          and{" "}
          <Link href="/privacy" target="_blank" className="underline">
            Privacy Policy (v{rules.privacyVersion})
          </Link>
          .
        </span>
      </label>
      {error && (
        <p role="alert" className="text-xs text-risk-text">
          {error}
        </p>
      )}
      <Button variant="primary" type="submit" disabled={busy}>
        {busy ? "Saving..." : submitLabel}
      </Button>
    </form>
  );
}

/** Records the answer against the signed-in account. Returns an error message, or null on success. */
export async function submitConsent(answer: EligibilityAnswer, source: "signup" | "gate"): Promise<string | null> {
  const res = await fetch("/api/v1/account/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...answer, source })
  });
  if (res.ok) return null;
  const json = await res.json().catch(() => null);
  return json?.message ?? "Could not save your confirmation.";
}
