import { SignupFlow } from "@/components/onboarding/signup-flow";
import { readEligibilityRules } from "@/lib/compliance/eligibility";

export const metadata = { title: "Start free - EdgeHub" };
// The eligibility rules are runtime settings (ELIGIBILITY_*), so read them per request, not at build time.
export const dynamic = "force-dynamic";

export default function SignupPage() {
  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <SignupFlow rules={readEligibilityRules()} />
    </div>
  );
}
