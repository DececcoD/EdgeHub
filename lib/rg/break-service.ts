/**
 * Breaks against the user's account (responsible-gambling stage D, audit
 * M15.04). Storage follows lib/user-activity.ts: Postgres when
 * USE_MOCK_DATA="false", memory otherwise, with no fallback between them.
 *
 * Carried-over exclusions: when a self-excluded user deletes their account,
 * a keyed one-way hash of the email is kept (founder decision, 2026-12-06),
 * and any later account with that email starts self-excluded until the same
 * end date. Checked on every status read, so it covers every sign-up path
 * (mock, Clerk, real data) without hooks. The hash is HMAC-SHA256 with
 * EXCLUSION_HASH_KEY: a plain hash of an email can be reversed by guessing
 * emails, a keyed one can't without the key.
 *
 * No Next.js imports here: scripts/ingest.ts reaches this through alert
 * evaluation. The page and API guards are in lib/rg/break-guards.ts.
 */
import { createHmac, randomBytes } from "node:crypto";
import * as db from "../db/rg-breaks";
import * as mem from "../mock/rg-breaks";
import { activityUserId, userActivityStore } from "../user-activity";
import { DEMO_USER_EMAIL } from "../auth/user-store";
import { breakState, decideNewBreak, decideReturn, type BreakDuration, type BreakState } from "./breaks";
import type { MockSession } from "../types";

const store = () => (userActivityStore() === "postgres" ? db : mem);
const devKey = randomBytes(32).toString("base64"); // memory mode only: hashes live in memory too

function hashKey(): string | null {
  const key = process.env.EXCLUSION_HASH_KEY?.trim();
  if (key) return key;
  return userActivityStore() === "memory" ? devKey : null;
}

export function emailHash(email: string): string | null {
  const key = hashKey();
  return key ? createHmac("sha256", key).update(email.trim().toLowerCase()).digest("hex") : null;
}

/** State by activity user ID and email - also used by alert delivery, which has no session. */
export async function getBreakStateFor(userId: string, email: string | null, now = new Date()): Promise<BreakState> {
  const hash = email ? emailHash(email) : null;
  const [rows, carried] = await Promise.all([store().listBreaks(userId), hash ? store().getExcludedEmail(hash) : null]);
  return breakState(rows, now, carried);
}

export async function getBreakState(session: MockSession, now = new Date()): Promise<BreakState> {
  return getBreakStateFor(await activityUserId(session), session.email, now);
}

export async function listBreakHistory(session: MockSession) {
  return store().listBreaks(await activityUserId(session));
}

type Result = { ok: true; state: BreakState } | { ok: false; code: string; message: string };

export async function startBreak(session: MockSession, kind: "cool_off" | "self_exclusion", duration: BreakDuration, now = new Date()): Promise<Result> {
  if (session.email.toLowerCase() === DEMO_USER_EMAIL) {
    return { ok: false, code: "DEMO_ACCOUNT", message: "The shared demo account can't take a break - it would lock every visitor out. Sign up for your own account." };
  }
  const userId = await activityUserId(session);
  const hash = emailHash(session.email);
  const [rows, carried] = await Promise.all([store().listBreaks(userId), hash ? store().getExcludedEmail(hash) : null]);
  const decision = decideNewBreak(rows, kind, duration, now, carried);
  if (!decision.ok) return { ok: false, code: "BREAK_NOT_ALLOWED", message: decision.reason };
  await store().addBreak(userId, decision.row);
  return { ok: true, state: await getBreakStateFor(userId, session.email, now) };
}

export async function requestReturn(session: MockSession, now = new Date()): Promise<Result> {
  const userId = await activityUserId(session);
  const hash = emailHash(session.email);
  const [rows, carried] = await Promise.all([store().listBreaks(userId), hash ? store().getExcludedEmail(hash) : null]);
  const decision = decideReturn(rows, now, carried);
  if (!decision.ok) return { ok: false, code: "RETURN_NOT_ALLOWED", message: decision.reason };
  await store().addBreak(userId, decision.row);
  return { ok: true, state: await getBreakStateFor(userId, session.email, now) };
}

/**
 * Before an account is deleted: if it is self-excluded right now, keep the
 * email hash so the exclusion outlives the account. Refuses (deleting
 * nothing) if the hash can't be made, rather than letting deletion become a
 * way out of a self-exclusion.
 */
export async function carryExclusionBeforeDeletion(userId: string, email: string): Promise<{ ok: true; carried: boolean } | { ok: false; message: string }> {
  const state = await getBreakStateFor(userId, email);
  if (state.status !== "self_exclusion") return { ok: true, carried: false };
  const hash = emailHash(email);
  if (!hash) return { ok: false, message: "This account is self-excluded and the server isn't configured to keep that after deletion (EXCLUSION_HASH_KEY is missing). Contact support." };
  await store().saveExcludedEmail(hash, state.endsAt);
  return { ok: true, carried: true };
}
