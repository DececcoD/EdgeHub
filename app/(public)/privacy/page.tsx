import { DocPage } from "@/components/docs/doc-page";
import { PRIVACY_VERSION } from "@/lib/compliance/eligibility"; // the version a user agrees to is recorded with their consent

export const metadata = { title: "Privacy - EdgeHub" };

export default function PrivacyPage() {
  return (
    <DocPage title="Privacy" version={`v${PRIVACY_VERSION} (draft - pending counsel review)`}>
      <p>
        This page describes EdgeHub&apos;s intended data practices for the prototype/beta phase. It is not yet a final
        legal document - specialized U.S. counsel review of the full data map, retention schedule, and deletion
        workflow is required before public launch.
      </p>
      <h2 className="font-display text-lg font-semibold">What we collect</h2>
      <p>Account email and preferences; the state you live in and your age and policy confirmations, with the date and policy version (you declare these at sign-up; no date of birth or ID is collected); bet-tracker entries you enter yourself; consent and unsubscribe events; product usage events needed to operate the service.</p>
      <h2 className="font-display text-lg font-semibold">What we never collect</h2>
      <p>Sportsbook credentials, payment-account access, or the ability to place a wager on your behalf.</p>
      <h2 className="font-display text-lg font-semibold">Your controls</h2>
      <p>From Account, at any time and on any plan, you can download everything we store about you as one file, correct your preferences, or delete your account. Deletion removes your account and all of its data at once; it can&apos;t be undone.</p>
    </DocPage>
  );
}
