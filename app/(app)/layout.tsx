import { redirect } from "next/navigation";
import { Sidebar } from "@/components/nav/sidebar";
import { TopBar } from "@/components/nav/topbar";
import { getSessionOrDemo } from "@/lib/auth/session";
import { getEligibility } from "@/lib/compliance/consent";
import { SessionReminder } from "@/components/rg/session-reminder";
import { DataStatusBanner } from "@/components/data-status/data-status-banner";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionOrDemo();
  // Responsible-gambling stage A (audit M15.01, §7 #7): no signed-in page is
  // shown until the server has a current age/jurisdiction and policy
  // confirmation for this user. The API routes check the same thing.
  if (!(await getEligibility(session)).ok) redirect("/eligibility");

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-h-screen flex-1 flex-col">
        <TopBar session={session} />
        <DataStatusBanner />
        <SessionReminder />
        <main className="flex-1 bg-paper-50 p-4 dark:bg-ink-950 md:p-6">{children}</main>
      </div>
    </div>
  );
}
