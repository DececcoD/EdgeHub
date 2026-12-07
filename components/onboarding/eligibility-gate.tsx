"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { EligibilityRules } from "@/lib/compliance/eligibility";
import { EligibilityForm, submitConsent } from "./eligibility-form";

export function EligibilityGate({ rules }: { rules: EligibilityRules }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <EligibilityForm
        rules={rules}
        busy={busy}
        onSubmit={async (answer) => {
          setBusy(true);
          setError(null);
          const err = await submitConsent(answer, "gate");
          if (err) {
            setError(err);
            setBusy(false);
            return;
          }
          router.push("/dashboard");
          router.refresh();
        }}
      />
      {error && (
        <p role="alert" className="mt-2 text-xs text-risk-text">
          {error}
        </p>
      )}
    </>
  );
}
