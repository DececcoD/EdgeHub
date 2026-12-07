/**
 * Shown on the tracker, portfolio and dashboard while a self-set limit is
 * reached (responsible-gambling stage C, audit M15.02). Plain wording, no
 * urgency or streak framing (responsible-use copy rules).
 */
import Link from "next/link";
import { LIMIT_SCOPE_NOTE } from "@/lib/rg/limits";

export function LimitBanner({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return (
    <section role="status" aria-label="Your limits" className="rounded-xs border border-paper-200 bg-paper-0 p-3 text-sm dark:border-ink-800 dark:bg-ink-900">
      <ul className="flex flex-col gap-1 font-medium text-caution-text">
        {messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-paper-muted dark:text-ink-muted">
        {LIMIT_SCOPE_NOTE} Consider taking a break. The National Council on Problem Gambling helpline is 1-800-522-4700, available
        24/7.{" "}
        <Link href="/account#limits" className="underline">
          Your limits
        </Link>
      </p>
    </section>
  );
}
