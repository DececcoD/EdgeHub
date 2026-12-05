"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Matches `ingest:live --watch`'s 60s cadence for leagues with a game in progress. */
const REFRESH_MS = 60_000;

/**
 * Re-renders the current page every minute while a game on it is in
 * progress, so live scores move without a manual reload. Inactive (renders
 * nothing, sets no timer) when no game is live.
 *
 * Why a timer and not the existing SSE stream (components/realtime/
 * live-indicator.tsx): ESPN ingestion runs as a separate CLI process, and
 * without REDIS_URL the realtime bus is in-process only, so it can't
 * deliver those updates. router.refresh() re-runs the server components
 * against the database instead, keeping client state (scroll, form input).
 *
 * Pauses while the tab is hidden; refreshes once on return if a refresh
 * was missed.
 */
export function LiveScoreRefresh({ active }: { active: boolean }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;
    let lastRefresh = Date.now();

    const refresh = () => {
      lastRefresh = Date.now();
      router.refresh();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefresh >= REFRESH_MS) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, router]);

  return null;
}
