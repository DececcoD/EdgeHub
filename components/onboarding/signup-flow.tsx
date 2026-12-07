"use client";

import { AUTH_MODE } from "@/lib/auth/client-mode";
import type { EligibilityRules } from "@/lib/compliance/eligibility";
import { SignupFlowMock } from "./signup-flow-mock";
import { SignupFlowClerk } from "./signup-flow-clerk";

export function SignupFlow({ rules }: { rules: EligibilityRules }) {
  return AUTH_MODE === "clerk" ? <SignupFlowClerk rules={rules} /> : <SignupFlowMock rules={rules} />;
}
