"use client";

/**
 * Deposits, withdrawals and fees (audit M12.04). Recorded in the ledger apart
 * from betting results: they move the user's own money and are never shown
 * as a win or a loss. A mistake is reversed, never edited or deleted.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Panel, PanelHeader } from "@/components/ui/primitives";
import { formatCurrency, formatSignedCurrency } from "@/lib/calc/format";
import type { CashSummary, LedgerEntry } from "@/lib/ledger/entries";

const TYPE_LABEL = { deposit: "Deposit", withdrawal: "Withdrawal", fee: "Fee" } as const;
const BOOKS = [
  { key: "fanduel", name: "FanDuel" },
  { key: "draftkings", name: "DraftKings" },
  { key: "betmgm", name: "BetMGM" },
  { key: "caesars", name: "Caesars" }
];
const bookName = (key: string | null) => BOOKS.find((b) => b.key === key)?.name ?? "-";
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
/** Today's date where the user is (not in UTC), as YYYY-MM-DD for <input type="date">. */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Today means now; an earlier day is stored at local noon, so it stays that day when shown. */
const effectiveAtFor = (date: string) => (date === localToday() ? new Date() : new Date(`${date}T12:00:00`)).toISOString();
const input = "mt-0.5 block w-full rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900";

export function CashMovements({ entries, summary, bettingNet }: { entries: LedgerEntry[]; summary: CashSummary; bettingNet: number }) {
  const router = useRouter();
  const [type, setType] = useState<"deposit" | "withdrawal" | "fee">("deposit");
  const [amount, setAmount] = useState("");
  const [book, setBook] = useState("");
  const [date, setDate] = useState(localToday);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function post(body: object, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/v1/tracker/cash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) {
      setMessage(json?.message ?? "Could not save.");
      return false;
    }
    setMessage(done);
    router.refresh();
    return true;
  }

  const reversed = new Set(entries.filter((e) => e.reversesId).map((e) => e.reversesId));
  const afterFees = bettingNet - summary.fees;

  return (
    <Panel>
      <PanelHeader title="Deposits, withdrawals and fees" subtitle="Your own money moving in and out of sportsbook accounts. Never counted as a win or a loss." />
      <div className="grid grid-cols-2 gap-3 px-4 pt-3 text-sm sm:grid-cols-5">
        <Figure label="Deposited" value={formatCurrency(summary.deposited)} />
        <Figure label="Withdrawn" value={formatCurrency(summary.withdrawn)} />
        <Figure label="Fees" value={formatCurrency(summary.fees)} />
        <Figure label="Betting result, all time" value={formatSignedCurrency(bettingNet)} />
        <Figure label="Result after fees" value={formatSignedCurrency(afterFees)} />
      </div>
      <form
        aria-label="Record a deposit, withdrawal or fee"
        className="grid grid-cols-2 items-end gap-2 p-4 text-sm sm:grid-cols-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const n = Number(amount);
          if (!amount.trim() || !Number.isFinite(n) || n <= 0) return setMessage("Enter an amount above $0.");
          if (!date || date > localToday()) return setMessage("The date can't be in the future.");
          const ok = await post({ action: "add", type, amount: Math.round(n * 100) / 100, sportsbookKey: book || null, effectiveAt: effectiveAtFor(date) }, "Saved.");
          if (ok) setAmount("");
        }}
      >
        <label className="text-xs font-medium">
          Type
          <select className={input} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="deposit">Deposit</option>
            <option value="withdrawal">Withdrawal</option>
            <option value="fee">Fee</option>
          </select>
        </label>
        <label className="text-xs font-medium">
          Amount ($)
          <input className={input} type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="text-xs font-medium">
          Sportsbook (optional)
          <select className={input} value={book} onChange={(e) => setBook(e.target.value)}>
            <option value="">Not specified</option>
            {BOOKS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          Date
          <input className={input} type="date" max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            Record
          </Button>
        </div>
        {message && (
          <p role="status" className="col-span-2 text-xs text-paper-muted dark:text-ink-muted sm:col-span-5">
            {message}
          </p>
        )}
      </form>
      {entries.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-paper-muted dark:text-ink-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Date</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Sportsbook</th>
              <th className="px-4 py-2 text-right font-medium">Amount</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {[...entries].reverse().map((e) => (
              <tr key={e.id} className="border-t border-paper-200 dark:border-ink-800">
                <td className="px-4 py-2">{day(e.effectiveAt)}</td>
                <td className="px-4 py-2">
                  {TYPE_LABEL[e.type as keyof typeof TYPE_LABEL]}
                  {e.reversesId && " (reversal)"}
                </td>
                <td className="px-4 py-2">{bookName(e.sportsbookKey)}</td>
                <td className="px-4 py-2 text-right font-mono tabular">{formatSignedCurrency(e.amount)}</td>
                <td className="px-4 py-2 text-right">
                  {reversed.has(e.id) ? (
                    <span className="text-xs text-paper-muted dark:text-ink-muted">Reversed</span>
                  ) : (
                    !e.reversesId && (
                      <Button type="button" disabled={busy} onClick={() => post({ action: "reverse", entryId: e.id }, "Reversed.")}>
                        Reverse
                      </Button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="px-4 pb-4 pt-2 text-xs text-paper-muted dark:text-ink-muted">
        Entered by you, not read from any sportsbook. To fix a mistake, reverse the entry and record it again; nothing is edited or
        deleted. Result after fees is your betting result minus the fees recorded here.
      </p>
    </Panel>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-paper-muted dark:text-ink-muted">{label}</p>
      <p className="font-mono tabular">{value}</p>
    </div>
  );
}
