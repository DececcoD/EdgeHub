/**
 * A tracked bet's closing-line value (lib/clv/capture.ts): the price it got
 * against the closing price, with where that price came from. When there is
 * no fair closing price, says so and why; never shows a zero.
 */
import { clvDecimalRatio } from "@/lib/calc/performance";
import { decimalToAmerican } from "@/lib/calc/odds";
import { formatAmerican, formatSignedPercent } from "@/lib/calc/format";
import type { TrackedBet } from "@/lib/types";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ClvCell({ bet }: { bet: Pick<TrackedBet, "oddsDecimal" | "closingDecimalOdds" | "closingSource" | "closingObservedAt" | "closingUnavailableReason"> }) {
  if (bet.closingDecimalOdds !== null) {
    const clv = clvDecimalRatio(bet.oddsDecimal, bet.closingDecimalOdds);
    const source = bet.closingSource === "captured" && bet.closingObservedAt ? `our last price before the start (${time(bet.closingObservedAt)})` : "entered by you";
    return (
      <div>
        <span className={`font-mono tabular ${clv > 0 ? "text-signal-text" : clv < 0 ? "text-risk-text" : ""}`}>{formatSignedPercent(clv * 100)}</span>
        <p className="text-xs text-paper-muted dark:text-ink-muted">
          Closed {formatAmerican(decimalToAmerican(bet.closingDecimalOdds))}, {source}
        </p>
      </div>
    );
  }
  if (bet.closingUnavailableReason) {
    return (
      <details className="text-xs">
        <summary className="cursor-pointer text-paper-muted dark:text-ink-muted">Unavailable</summary>
        <p className="mt-1 max-w-56">{bet.closingUnavailableReason}</p>
      </details>
    );
  }
  return <span className="text-xs text-paper-muted dark:text-ink-muted">Checked after the game starts</span>;
}
