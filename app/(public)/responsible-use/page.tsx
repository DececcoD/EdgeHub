import { DocPage } from "@/components/docs/doc-page";

export const metadata = { title: "Responsible use - EdgeHub" };

export default function ResponsibleUsePage() {
  return (
    <DocPage title="Responsible use" version="v1.0">
      <p>
        EdgeHub is an information and tracking tool, not a sportsbook. If wagering stops being fun, or starts feeling
        difficult to control, these resources are here regardless of your plan or account status.
      </p>
      <ul className="list-inside list-disc space-y-1">
        <li>National Council on Problem Gambling helpline: 1-800-522-4700, available 24/7.</li>
        <li>You can set weekly and monthly spending and loss limits from Account, on any plan. Lowering a limit applies at once; raising or removing one waits 24 hours. EdgeHub can&apos;t stop bets at a sportsbook, so these limits warn you about what you track here; for a hard stop, use your sportsbook&apos;s own deposit and loss limits.</li>
        <li>You can set quiet hours on each alert, and a bankroll and stake cap from Account, at any time.</li>
        <li>You can take a break from Account: a cool-off of 24 hours, 7 days or 30 days, or a self-exclusion of 6 months, 1 year or permanently. During a break, odds, opportunities and alerts are closed; your tracker, portfolio and data stay available. A break can&apos;t be ended early. After a self-exclusion ends, you choose when to come back, and access returns 24 hours later. A self-exclusion stays with your email even if you delete your account. A break covers EdgeHub only; your sportsbook and your state run their own self-exclusion programs.</li>
        <li>You can also turn on a reminder of how long you&apos;ve been on EdgeHub (every 60 minutes unless you change it).</li>
        <li>You can pause any alert without deleting your tracker history. You can download all your data or delete your account from Account at any time, on any plan. Pausing your whole account isn&apos;t available yet.</li>
        <li>EdgeHub notification copy never uses urgency, loss-chasing language, or streak framing.</li>
      </ul>
      <p>
        Nothing on EdgeHub is a &quot;lock,&quot; a guaranteed outcome, or advice to wager. Every probability shown is an
        estimate with disclosed uncertainty, and the decision to act on it - or not - is always yours.
      </p>
    </DocPage>
  );
}
