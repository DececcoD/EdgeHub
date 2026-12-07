/**
 * Where betting-signal pages send a user who is on a break (responsible
 * gambling stage D, audit M15.04). Says what is closed, until when, and what
 * stays open.
 */
import Link from "next/link";
import { getSessionOrDemo } from "@/lib/auth/session";
import { DEMO_USER_EMAIL } from "@/lib/auth/user-store";
import { getBreakState } from "@/lib/rg/break-service";
import { breakMessage } from "@/lib/rg/break-guards";
import { BreakControls } from "@/components/rg/break-controls";
import { Panel } from "@/components/ui/primitives";

const OPEN = [
  { href: "/tracker", label: "Bet tracker" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/learn", label: "Learn" },
  { href: "/account", label: "Account, limits and your data" },
  { href: "/responsible-use", label: "Help resources" }
];

export default async function BreakPage() {
  const session = await getSessionOrDemo();
  const state = await getBreakState(session);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Panel className="flex flex-col gap-2 p-4">
        <h1 className="font-display text-lg font-semibold">{state.status === "none" ? "You're not on a break" : "You're taking a break"}</h1>
        {state.status !== "none" && <p>{breakMessage(state)}</p>}
        <p className="text-sm text-paper-muted dark:text-ink-muted">
          {state.status === "none" ? "Everything is open. You can start a break below." : "Odds, opportunities, the analyzer, prediction markets and alerts are closed. These stay open:"}
        </p>
        <ul className="flex flex-wrap gap-3 text-sm">
          {OPEN.map((o) => (
            <li key={o.href}>
              <Link href={o.href} className="text-info-text hover:underline">
                {o.label}
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
      <BreakControls state={state} isDemo={session.email.toLowerCase() === DEMO_USER_EMAIL} />
    </div>
  );
}
