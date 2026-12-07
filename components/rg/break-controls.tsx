"use client";

/**
 * Take a break (responsible-gambling stage D, audit M15.04). Shown on the
 * Account page and on /break. A cool-off or self-exclusion can't be ended
 * early or made shorter, only longer; the server enforces that, this just
 * says so before the user commits.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Panel, PanelHeader } from "@/components/ui/primitives";
import { COOL_OFF_DURATIONS, DURATION_LABEL, SELF_EXCLUSION_DURATIONS, type BreakDuration, type BreakState } from "@/lib/rg/breaks";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function BreakControls({ state, isDemo }: { state: BreakState; isDemo: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function post(body: object) {
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/v1/account/break", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) {
      setMessage(json?.message ?? "Something went wrong. Nothing was changed.");
      return;
    }
    router.push("/break");
    router.refresh();
  }

  return (
    <Panel>
      <div id="break" />
      <PanelHeader title="Take a break" subtitle="Step away from betting signals and alerts for a while. A break can't be ended early." />
      <div className="flex flex-col gap-4 p-4 text-sm">
        <CurrentState state={state} />
        {state.status === "return_required" ? (
          <div className="flex flex-col gap-2">
            <p>When you&apos;re ready, you can ask to come back. Access returns 24 hours after you ask.</p>
            <div>
              <Button type="button" disabled={busy} onClick={() => post({ action: "return" })}>
                I want to come back
              </Button>
            </div>
          </div>
        ) : isDemo ? (
          <p className="text-paper-muted dark:text-ink-muted">The shared demo account can&apos;t take a break. Sign up for your own account to use this.</p>
        ) : (
          <>
            {state.status !== "self_exclusion" && (
              <BreakForm
                title={state.status === "cool_off" ? "Make your cool-off longer" : "Cool-off"}
                description="Betting signals, odds and alerts are paused. Your tracker, portfolio, account and data stay available."
                kind="cool_off"
                durations={COOL_OFF_DURATIONS}
                busy={busy}
                onStart={(duration) => post({ action: "start", kind: "cool_off", duration, confirm: true })}
              />
            )}
            <BreakForm
              title={state.status === "self_exclusion" ? "Make your self-exclusion longer" : "Self-exclusion"}
              description="For a longer break. When it ends, access stays closed until you ask to come back, and then waits another 24 hours. If you delete your account while self-excluded, a one-way code of your email is kept so a new account with that email is excluded too."
              kind="self_exclusion"
              durations={SELF_EXCLUSION_DURATIONS}
              busy={busy}
              onStart={(duration) => post({ action: "start", kind: "self_exclusion", duration, confirm: true })}
            />
          </>
        )}
        {message && (
          <p role="alert" className="text-xs text-risk-text">
            {message}
          </p>
        )}
        <p className="text-xs text-paper-muted dark:text-ink-muted">
          A break here covers EdgeHub only. To stop betting itself, use your sportsbook&apos;s own self-exclusion, or your state&apos;s
          program. Need to talk to someone? The National Council on Problem Gambling helpline is 1-800-522-4700, available 24/7.
        </p>
      </div>
    </Panel>
  );
}

function CurrentState({ state }: { state: BreakState }) {
  switch (state.status) {
    case "none":
      return null;
    case "cool_off":
      return <p className="font-medium">You&apos;re on a cool-off until {when(state.endsAt!)}.</p>;
    case "self_exclusion":
      return <p className="font-medium">{state.endsAt ? `You're self-excluded until ${when(state.endsAt)}.` : "You're self-excluded permanently."}</p>;
    case "return_wait":
      return <p className="font-medium">You&apos;ve asked to come back. Access returns {when(state.endsAt!)}.</p>;
    case "return_required":
      return <p className="font-medium">Your self-exclusion ended {when(state.endedAt)}.</p>;
  }
}

function BreakForm({
  title,
  description,
  kind,
  durations,
  busy,
  onStart
}: {
  title: string;
  description: string;
  kind: "cool_off" | "self_exclusion";
  durations: BreakDuration[];
  busy: boolean;
  onStart: (d: BreakDuration) => void;
}) {
  const [duration, setDuration] = useState<BreakDuration>(durations[0]!);
  const [confirmed, setConfirmed] = useState(false);
  const id = `break-${kind}`;
  return (
    <form
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2 rounded-xs border border-paper-200 p-3 dark:border-ink-800"
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmed) onStart(duration);
      }}
    >
      <p id={`${id}-title`} className="font-medium">
        {title}
      </p>
      <p className="text-xs text-paper-muted dark:text-ink-muted">{description}</p>
      <label htmlFor={`${id}-duration`} className="text-xs">
        How long
      </label>
      <select
        id={`${id}-duration`}
        className="w-40 rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900"
        value={duration}
        onChange={(e) => setDuration(e.target.value as BreakDuration)}
      >
        {durations.map((d) => (
          <option key={d} value={d}>
            {DURATION_LABEL[d]}
          </option>
        ))}
      </select>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        I understand this can&apos;t be ended early.
      </label>
      <div>
        <Button type="submit" disabled={busy || !confirmed}>
          {kind === "cool_off" ? "Start cool-off" : "Self-exclude"}
        </Button>
      </div>
    </form>
  );
}
