/**
 * Full data export and account deletion (responsible-gambling stage B,
 * audit M15.03, §7 #8). Free on every plan, and reachable even when the
 * eligibility gate has locked the account (lib/compliance/consent.ts):
 * someone who can't use EdgeHub can still take their data or leave.
 *
 * Stores, following the existing seams with no fallback between them:
 * - user activity: Postgres when USE_MOCK_DATA="false" (lib/user-activity.ts), else memory;
 * - consent records: Postgres for real data or real auth (lib/compliance/consent.ts), else memory;
 * - the account itself: the `users` row (Clerk, or real data) and/or the
 *   mock sign-in store.
 */
import { clerkClient } from "@clerk/nextjs/server";
import * as dbAccount from "../db/account";
import * as memActivity from "../mock/user-data";
import * as memConsent from "../mock/consent";
import * as memLimits from "../mock/rg-limits";
import * as memBreaks from "../mock/rg-breaks";
import { carryExclusionBeforeDeletion } from "../rg/break-service";
import { DEMO_USER_EMAIL, deleteUser as deleteMockUser } from "../auth/user-store";
import { activityUserId, forgetActivityUser, userActivityStore } from "../user-activity";
import { consentStore, listConsents } from "../compliance/consent";
import { log } from "../observability";
import type { MockSession } from "../types";

const isClerk = () => process.env.AUTH_PROVIDER === "clerk";
const usesPostgres = () => userActivityStore() === "postgres" || consentStore() === "postgres";

export const EXPORT_FORMAT_VERSION = 1;

export async function exportAccount(session: MockSession) {
  const base = {
    format: "edgehub-account-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    note: "Everything EdgeHub stores about your account. Market and odds data are not personal and are not included."
  };
  if (usesPostgres()) {
    const userId = await activityUserId(session);
    const data = await dbAccount.exportUserData(userId);
    // In the mock-auth + real-data combination, preferences live in the mock sign-in store, not user_profiles.
    return { ...base, ...data, profile: data.profile ?? session.preferences, plan: session.plan, ...(userActivityStore() === "memory" ? memoryActivity(session.userId) : {}) };
  }
  return {
    ...base,
    user: { id: session.userId, email: session.email, role: session.role },
    profile: session.preferences,
    plan: session.plan,
    consents: await listConsents(session),
    ...memoryActivity(session.userId)
  };
}

function memoryActivity(userId: string) {
  return { ...memActivity.exportUserData(userId), limits: memLimits.listLimitSettings(userId), limitEvents: memLimits.listLimitEvents(userId), breaks: memBreaks.listBreaks(userId) };
}

export type DeleteAccountResult =
  | { ok: true; deleted: Record<string, number>; signInRemoved: boolean; warning?: string }
  | { ok: false; code: "DEMO_ACCOUNT" | "CONFIRMATION_MISMATCH" | "SUBSCRIPTION_ACTIVE" | "EXCLUSION_NOT_KEPT"; message: string; status: number };

const LIVE_SUBSCRIPTION = ["active", "trialing", "past_due", "unpaid"];

/**
 * Deletes the account and everything stored about it. The user must type
 * their email to confirm. Refused for the shared demo fixture and while a
 * Stripe subscription is still live (it would keep billing a deleted account).
 *
 * A self-excluded account keeps its exclusion: before deleting, a keyed
 * one-way hash of the email is stored (founder decision, 2026-12-06; stage D),
 * so a new sign-up with that email starts excluded until the same end date.
 * If that can't be done, nothing is deleted.
 */
export async function deleteAccount(session: MockSession, confirmEmail: string): Promise<DeleteAccountResult> {
  if (session.email.toLowerCase() === DEMO_USER_EMAIL) {
    return { ok: false, code: "DEMO_ACCOUNT", status: 400, message: "The shared demo account can't be deleted. Sign up for your own account to try this." };
  }
  if (confirmEmail.trim().toLowerCase() !== session.email.toLowerCase()) {
    return { ok: false, code: "CONFIRMATION_MISMATCH", status: 400, message: "Type your account email exactly to confirm deletion." };
  }

  const deleted: Record<string, number> = {};
  let clerkUserId: string | null = null;

  const carry = await carryExclusionBeforeDeletion(await activityUserId(session), session.email);
  if (!carry.ok) return { ok: false, code: "EXCLUSION_NOT_KEPT", status: 503, message: carry.message };

  if (usesPostgres()) {
    const userId = await activityUserId(session);
    const record = await dbAccount.getAccountRecord(userId);
    const sub = record?.subscription;
    if (sub?.stripeSubscriptionId && LIVE_SUBSCRIPTION.includes(sub.status)) {
      return { ok: false, code: "SUBSCRIPTION_ACTIVE", status: 409, message: "Cancel your paid plan in Billing first, then delete your account." };
    }
    clerkUserId = record?.clerkUserId ?? null;
    Object.assign(deleted, await dbAccount.deleteUserData(userId));
  }
  if (userActivityStore() === "memory") Object.assign(deleted, memActivity.deleteUserData(session.userId), memLimits.deleteLimitData(session.userId), { breaks: memBreaks.deleteBreaks(session.userId) });
  if (consentStore() === "memory") deleted.consents = memConsent.deleteConsents(session.userId);
  forgetActivityUser(session.email);

  if (!isClerk()) {
    deleteMockUser(session.userId);
    return { ok: true, deleted, signInRemoved: true };
  }
  // Clerk holds the sign-in. The local data is already gone at this point; if Clerk fails, signing in again
  // would only create a new, empty account, so this is reported rather than rolled back.
  if (!clerkUserId) return { ok: true, deleted, signInRemoved: false, warning: "No sign-in record was linked to this account." };
  try {
    await (await clerkClient()).users.deleteUser(clerkUserId);
    return { ok: true, deleted, signInRemoved: true };
  } catch (error) {
    log.error("account_delete_clerk_failed", { reason: error instanceof Error ? error.message : String(error) });
    return { ok: true, deleted, signInRemoved: false, warning: "Your data was deleted, but removing your sign-in failed. Contact support to finish." };
  }
}
