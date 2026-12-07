"use client";

/**
 * Spending and loss limits (responsible-gambling stage C, audit M15.02).
 * Not paywalled: every plan gets them. Lowering a limit applies at once;
 * raising or removing it waits 24 hours.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Panel, PanelHeader } from "@/components/ui/primitives";
import { LIMIT_SCOPE_NOTE, type LimitKind, type LimitPeriod, type LimitSetting, type PeriodUsage } from "@/lib/rg/limits";

const ROWS: { kind: LimitKind; period: LimitPeriod; label: string; usageLabel: string }[] = [
  { kind: "stake", period: "week", label: "Weekly spending limit", usageLabel: "staked in the last 7 days" },
  { kind: "stake", period: "month", label: "Monthly spending limit", usageLabel: "staked in the last 30 days" },
  { kind: "loss", period: "week", label: "Weekly loss limit", usageLabel: "lost in the last 7 days" },
  { kind: "loss", period: "month", label: "Monthly loss limit", usageLabel: "lost in the last 30 days" }
];

const money = (n: number) => `$${n.toFixed(2)}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function LimitsForm({ settings, usage }: { settings: LimitSetting[]; usage: Record<LimitPeriod, PeriodUsage> }) {
  return (
    <Panel>
      <div id="limits" />
      <PanelHeader title="Spending and loss limits" subtitle="Set your own limits. Lowering one applies now; raising or removing one waits 24 hours." />
      <div className="flex flex-col divide-y divide-paper-200 px-4 dark:divide-ink-800">
        {ROWS.map((r) => (
          <LimitRow
            key={`${r.kind}-${r.period}`}
            row={r}
            setting={settings.find((s) => s.kind === r.kind && s.period === r.period)!}
            used={r.kind === "stake" ? usage[r.period].staked : usage[r.period].loss}
          />
        ))}
      </div>
      <p className="px-4 pb-4 pt-2 text-xs text-paper-muted dark:text-ink-muted">
        {LIMIT_SCOPE_NOTE} Need to talk to someone? The National Council on Problem Gambling helpline is 1-800-522-4700, available
        24/7. See also{" "}
        <a href="/responsible-use" className="underline">
          Responsible use
        </a>
        .
      </p>
    </Panel>
  );
}

function LimitRow({ row, setting, used }: { row: (typeof ROWS)[number]; setting: LimitSetting; used: number }) {
  const router = useRouter();
  const [value, setValue] = useState(setting.amount?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save(amount: number | null) {
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/v1/account/limits", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: row.kind, period: row.period, amount })
    });
    const json = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) {
      setMessage(json?.message ?? "Could not save this limit.");
      return;
    }
    const applied = json?.data?.applied;
    setMessage(applied === "after_delay" ? "Saved. This change takes effect in 24 hours." : applied === "now" ? "Saved. In effect now." : "No change.");
    router.refresh();
  }

  const reached = setting.amount !== null && used >= setting.amount;
  const inputId = `limit-${row.kind}-${row.period}`;
  return (
    <form
      className="flex flex-col gap-1 py-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(value);
        if (!value.trim() || !Number.isFinite(n) || n <= 0) {
          setMessage("Enter an amount above $0, or use Remove.");
          return;
        }
        void save(Math.round(n * 100) / 100);
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label htmlFor={inputId} className="font-medium">
          {row.label}
        </label>
        <span className={reached ? "text-risk-text" : "text-paper-muted dark:text-ink-muted"}>
          {money(used)} {row.usageLabel}
          {setting.amount !== null && ` of ${money(setting.amount)}`}
          {reached && " (limit reached)"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-paper-muted dark:text-ink-muted">$</span>
        <input
          id={inputId}
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          placeholder="No limit"
          className="w-32 rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        {setting.amount !== null && !setting.pendingRemove && (
          <Button type="button" disabled={busy} onClick={() => save(null)}>
            Remove
          </Button>
        )}
      </div>
      {setting.pendingEffectiveAt && (
        <p className="text-xs text-caution-text">
          {setting.pendingRemove ? "Removal" : `Change to ${money(setting.pendingAmount!)}`} takes effect {when(setting.pendingEffectiveAt)}. Until
          then, {setting.amount !== null ? `${money(setting.amount)} applies` : "no limit applies"}.
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-paper-muted dark:text-ink-muted">
          {message}
        </p>
      )}
    </form>
  );
}
