"use client";

/**
 * Session reminder (responsible-gambling stage D, audit M15.04): after a set
 * length of continuous use, a notice says how long the user has been here and
 * offers a break. On by default at 60 minutes; the user can change or turn it
 * off from the Account page. Kept in this browser (localStorage), not on the
 * server: it is a reminder, not a control, and needs no account data.
 * Time is counted from the first page in this browser tab session.
 */
import Link from "next/link";
import { useEffect, useState } from "react";

const SETTING_KEY = "edgehub.sessionReminderMinutes";
const START_KEY = "edgehub.sessionStartedAt";
const OPTIONS = [0, 30, 60, 120] as const; // 0 = off
const DEFAULT_MINUTES = 60;

function readMinutes(): number {
  const raw = Number(globalThis.localStorage?.getItem(SETTING_KEY) ?? DEFAULT_MINUTES);
  return (OPTIONS as readonly number[]).includes(raw) ? raw : DEFAULT_MINUTES;
}

function sessionStart(): number {
  const existing = Number(sessionStorage.getItem(START_KEY));
  if (existing > 0) return existing;
  const now = Date.now();
  sessionStorage.setItem(START_KEY, String(now));
  return now;
}

export function SessionReminder() {
  const [elapsedMinutes, setElapsedMinutes] = useState<number | null>(null);

  useEffect(() => {
    const check = () => {
      const minutes = readMinutes();
      if (!minutes) return setElapsedMinutes(null);
      const elapsed = Math.floor((Date.now() - sessionStart()) / 60000);
      setElapsedMinutes(elapsed >= minutes ? elapsed : null);
    };
    check();
    const timer = setInterval(check, 30_000);
    return () => clearInterval(timer);
  }, []);

  if (elapsedMinutes === null) return null;
  const hours = Math.floor(elapsedMinutes / 60);
  const spent = hours ? `${hours} hour${hours > 1 ? "s" : ""}${elapsedMinutes % 60 ? ` ${elapsedMinutes % 60} min` : ""}` : `${elapsedMinutes} minutes`;
  return (
    <div role="status" aria-label="Session reminder" className="flex flex-wrap items-center gap-3 border-b border-caution-text/30 bg-paper-0 px-4 py-2 text-sm dark:bg-ink-900">
      <span>You&apos;ve been on EdgeHub for {spent}.</span>
      <Link href="/account#break" className="underline">
        Take a break
      </Link>
      <button
        type="button"
        className="underline"
        onClick={() => {
          sessionStorage.setItem(START_KEY, String(Date.now()));
          setElapsedMinutes(null);
        }}
      >
        Keep going
      </button>
    </div>
  );
}

export function SessionReminderSetting() {
  const [minutes, setMinutes] = useState<number>(DEFAULT_MINUTES);
  useEffect(() => setMinutes(readMinutes()), []);
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      Remind me how long I&apos;ve been here
      <select
        className="rounded-xs border border-paper-200 bg-paper-0 px-2 py-1 dark:border-ink-800 dark:bg-ink-900"
        value={minutes}
        onChange={(e) => {
          const n = Number(e.target.value);
          localStorage.setItem(SETTING_KEY, String(n));
          setMinutes(n);
        }}
      >
        {OPTIONS.map((n) => (
          <option key={n} value={n}>
            {n === 0 ? "Never" : `Every ${n} minutes`}
          </option>
        ))}
      </select>
    </label>
  );
}
