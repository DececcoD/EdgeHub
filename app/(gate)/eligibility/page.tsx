/**
 * The eligibility gate (responsible-gambling stage A, audit M15.01). Every
 * signed-in page redirects here until the user's recorded consent satisfies
 * the current rules (app/(app)/layout.tsx): existing accounts that never
 * confirmed on the server, a new policy version, or a tightened age or
 * jurisdiction rule. Outside app/(app) so it is not itself gated.
 */
import { redirect } from "next/navigation";
import { getSessionOrDemo } from "@/lib/auth/session";
import { getEligibility } from "@/lib/compliance/consent";
import { readEligibilityRules } from "@/lib/compliance/eligibility";
import { Panel } from "@/components/ui/primitives";
import { LogoutButton } from "@/components/nav/logout-button";
import { EligibilityGate } from "@/components/onboarding/eligibility-gate";
import { DataControls } from "@/components/account/data-controls";
import { DEMO_USER_EMAIL } from "@/lib/auth/user-store";

export const metadata = { title: "Confirm eligibility - EdgeHub" };
export const dynamic = "force-dynamic";

const NOTICE: Record<string, string> = {
  missing: "Before you continue, confirm where you live and that you meet the age requirement there.",
  outdated: "Our Terms, Privacy Policy or eligibility wording changed. Please review and confirm again.",
  age_rule_changed: "The minimum age has changed. Please confirm again.",
  jurisdiction_not_allowed:
    "EdgeHub isn't available in the location you gave. If you've moved, update it below. Your account and history are kept."
};

export default async function EligibilityPage() {
  const session = await getSessionOrDemo();
  const verdict = await getEligibility(session);
  if (verdict.ok) redirect("/dashboard");

  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <Panel className="p-6">
        <p className="font-display text-lg font-semibold">Confirm eligibility</p>
        <p className="mb-3 mt-1 text-sm text-paper-muted dark:text-ink-muted">{NOTICE[verdict.reason]}</p>
        <EligibilityGate rules={readEligibilityRules()} />
        <div className="mt-4 flex items-center justify-between text-xs text-paper-muted dark:text-ink-muted">
          <span>Signed in as {session.email}</span>
          <LogoutButton />
        </div>
      </Panel>
      <div className="mt-4">
        <DataControls email={session.email} isDemo={session.email.toLowerCase() === DEMO_USER_EMAIL} />
      </div>
    </div>
  );
}
