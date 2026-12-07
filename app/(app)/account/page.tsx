import { getSessionOrDemo } from "@/lib/auth/session";
import { PreferencesForm } from "@/components/account/preferences-form";
import { PlanSelector } from "@/components/account/plan-selector";
import { BankrollForm } from "@/components/account/bankroll-form";
import { DataControls } from "@/components/account/data-controls";
import { LimitsForm } from "@/components/rg/limits-form";
import { BreakControls } from "@/components/rg/break-controls";
import { SessionReminderSetting } from "@/components/rg/session-reminder";
import { getBreakState } from "@/lib/rg/break-service";
import { getLimitStatus } from "@/lib/rg/service";
import { DEMO_USER_EMAIL } from "@/lib/auth/user-store";
import { Panel, PanelHeader } from "@/components/ui/primitives";
import { activityUserId, getBankroll } from "@/lib/user-activity";

export default async function AccountPage() {
  const session = await getSessionOrDemo();
  const userId = await activityUserId(session);
  const bankroll = await getBankroll(userId);
  const limitStatus = await getLimitStatus(userId);
  const breakState = await getBreakState(session);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Panel className="p-4">
        <p className="text-xs uppercase tracking-wide text-paper-muted dark:text-ink-muted">Signed in as</p>
        <p className="font-display text-lg font-semibold">{session.email}</p>
      </Panel>

      <PlanSelector currentPlan={session.plan} />
      <PreferencesForm preferences={session.preferences} />
      <BankrollForm bankroll={bankroll} />
      <LimitsForm settings={limitStatus.settings} usage={limitStatus.usage} />
      <BreakControls state={breakState} isDemo={session.email.toLowerCase() === DEMO_USER_EMAIL} />
      <DataControls email={session.email} isDemo={session.email.toLowerCase() === DEMO_USER_EMAIL} />

      <Panel>
        <PanelHeader title="Responsible use" subtitle="Section 12.2 - self-set limits, no coercive copy" />
        <div className="flex flex-col gap-2 p-4 text-sm">
          <p className="text-paper-muted dark:text-ink-muted">
            EdgeHub never places wagers and never guarantees an outcome. For a short break from notifications, you can pause any
            alert from the{" "}
            <a href="/alerts" className="underline">
              Alerts
            </a>{" "}
            page. For a longer one, use Take a break above. Your tracker history is kept either way; nothing is deleted.
          </p>
          <SessionReminderSetting />
          <div className="flex gap-2">
            <a href="/responsible-use" className="inline-flex items-center rounded-xs border border-paper-200 px-3 py-1.5 text-sm font-medium hover:bg-paper-50 dark:border-ink-800 dark:hover:bg-ink-800">
              Get help resources
            </a>
          </div>
        </div>
      </Panel>
    </div>
  );
}
