"use client";

/**
 * Your data: full export and account deletion (responsible-gambling stage B,
 * audit M15.03, §7 #8). Free on every plan. Shown on the Account page and on
 * the /eligibility gate, so a locked-out user can still use both.
 */
import { useState } from "react";
import { Button, Panel, PanelHeader } from "@/components/ui/primitives";

export function DataControls({ email, isDemo = false }: { email: string; isDemo?: boolean }) {
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = confirm.trim().toLowerCase() === email.toLowerCase();

  return (
    <Panel>
      <PanelHeader title="Your data" subtitle="Download everything we store about you, or delete your account" />
      <div className="flex flex-col gap-4 p-4 text-sm">
        <div className="flex flex-col gap-2">
          <p className="text-paper-muted dark:text-ink-muted">
            One JSON file with your profile, confirmations, tracked bets (with your notes), prediction positions, alerts and
            their history, watchlist, bankroll and AI usage.
          </p>
          <a
            href="/api/v1/account/export"
            download
            className="inline-flex w-fit items-center rounded-xs border border-paper-200 px-3 py-1.5 font-medium hover:bg-paper-50 dark:border-ink-800 dark:hover:bg-ink-800"
          >
            Download my data
          </a>
        </div>

        <form
          className="flex flex-col gap-2 border-t border-paper-200 pt-4 dark:border-ink-800"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!matches) return;
            setBusy(true);
            setError(null);
            const res = await fetch("/api/v1/account", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ confirmEmail: confirm })
            });
            const json = await res.json().catch(() => null);
            if (!res.ok) {
              setError(json?.message ?? "Could not delete your account.");
              setBusy(false);
              return;
            }
            if (json?.data?.warning) window.alert(json.data.warning);
            window.location.assign("/");
          }}
        >
          <p className="font-medium">Delete my account</p>
          <p className="text-paper-muted dark:text-ink-muted">
            This permanently deletes your account and everything listed above. It can&apos;t be undone, so download your data
            first if you want a copy. If you have a paid plan, cancel it in Billing first.
          </p>
          {isDemo ? (
            <p className="text-xs text-paper-muted dark:text-ink-muted">The shared demo account can&apos;t be deleted.</p>
          ) : (
            <>
              <label className="text-xs font-medium">
                Type {email} to confirm
                <input
                  type="email"
                  autoComplete="off"
                  className="mt-0.5 block w-full rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              {error && (
                <p role="alert" className="text-xs text-risk-text">
                  {error}
                </p>
              )}
              <Button type="submit" variant="secondary" disabled={!matches || busy} className="w-fit border-risk-text text-risk-text">
                {busy ? "Deleting..." : "Delete my account permanently"}
              </Button>
            </>
          )}
        </form>
      </div>
    </Panel>
  );
}
