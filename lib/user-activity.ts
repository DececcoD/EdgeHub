/**
 * The one seam for per-user activity (sprint stage 6, audit §7 #2) - bets,
 * prediction positions, alerts, watchlist, bankroll and AI usage - mirroring
 * lib/data-source.ts: USE_MOCK_DATA picks the implementation and callers
 * never branch on it.
 *
 *   USE_MOCK_DATA="false" -> Postgres (lib/db/user-activity.ts): survives
 *                            restarts and deploys, shared across servers.
 *   otherwise             -> in memory (lib/mock/user-data.ts), with the demo
 *                            account's seeded history, exactly as before.
 *
 * Before this, user activity was in memory in EVERY mode, so real mode lost
 * every tracked bet, alert and watchlist entry on each restart. The data
 * source switch is the single control: there is no silent fallback from
 * Postgres to memory - a database error surfaces as an error.
 *
 * IDs: every function below takes the ID returned by activityUserId(session),
 * not session.userId directly - see that function.
 */
import * as mem from "./mock/user-data";
import * as db from "./db/user-activity";
import * as dbBankroll from "./db/queries";
import { getUserById } from "./auth/user-store";
import type { BetStatus } from "./calc/settlement";
import type { AlertDef, AlertFiredEvent, BankrollSettings, MockSession, PredictionPositionStatus } from "./types";

export type { CreateBetInput, CreatePredictionPositionInput, HistoryNote } from "./mock/user-data";

const inPostgres = () => process.env.USE_MOCK_DATA === "false";
const isClerk = () => process.env.AUTH_PROVIDER === "clerk";

export function userActivityStore(): "postgres" | "memory" {
  return inPostgres() ? "postgres" : "memory";
}

const dbUserIdByEmail = new Map<string, string>();

/**
 * The user ID activity is stored under.
 * - Memory store: the session's own ID, as before.
 * - Postgres + Clerk: session.userId already IS the `users.id` row (lib/auth/providers/clerk.ts).
 * - Postgres + mock auth (local development): the session ID only exists in
 *   memory, so the user gets a `users` row keyed by email (ensureUserForEmail).
 *   This is also what makes the bankroll work in that combination - it used
 *   to fail on the foreign key (see the old lib/data-source.ts note).
 */
export async function activityUserId(session: MockSession): Promise<string> {
  if (!inPostgres() || isClerk()) return session.userId;
  const key = session.email.toLowerCase();
  const cached = dbUserIdByEmail.get(key);
  if (cached) return cached;
  const id = await db.ensureUserForEmail(key, session.preferences.timezone || "UTC");
  dbUserIdByEmail.set(key, id);
  return id;
}

/** After an account is deleted, its cached `users.id` must not be reused for a new sign-up with the same email. */
export function forgetActivityUser(email: string): void {
  dbUserIdByEmail.delete(email.toLowerCase());
}

/** Email + timezone of an activity user ID (alert delivery, quiet hours). */
export async function getUserContact(userId: string): Promise<{ email: string; timezone: string } | null> {
  if (inPostgres()) return db.getUserContact(userId);
  const user = getUserById(userId);
  return user ? { email: user.email, timezone: user.preferences.timezone } : null;
}

// --- Tracked bets -----------------------------------------------------------

export const createBet = async (input: mem.CreateBetInput) => (inPostgres() ? db.createBet(input) : mem.createBet(input));
export const listBets = async (userId: string) => (inPostgres() ? db.listBets(userId) : mem.listBets(userId));
/** Bet ledger, oldest first (backlog #11). */
export const listLedgerEntries = async (userId: string) => (inPostgres() ? db.listLedgerEntries(userId) : mem.listLedgerEntries(userId));
/** Deposits, withdrawals and fees (M12.04). */
export const addCashMovement = async (userId: string, draft: import("./ledger/entries").LedgerEntryDraft, sportsbookKey: import("./types").SportsbookKey | null) =>
  inPostgres() ? db.addCashMovement(userId, draft, sportsbookKey) : mem.addCashMovement(userId, draft, sportsbookKey);
export const reverseCashMovement = async (userId: string, entryId: string) => (inPostgres() ? db.reverseCashMovement(userId, entryId) : mem.reverseCashMovement(userId, entryId));
/**
 * CLV capture (lib/clv/capture.ts) for one user's started bets. Real data only: it reads our own
 * odds snapshots, and the mock store has none, so in mock mode nothing is captured (never invented).
 */
export const captureClosingLines = async (userId: string) =>
  inPostgres() ? (await import("./db/clv")).captureClosingLines({ userId }) : { checked: 0, captured: 0, unavailable: 0 };
export const countBets = async (userId: string) => (inPostgres() ? db.countBets(userId) : mem.listBets(userId).length);
export const settleTrackedBet = async (
  userId: string,
  betId: string,
  status: BetStatus,
  opts?: Parameters<typeof mem.settleTrackedBet>[3]
) => (inPostgres() ? db.settleTrackedBet(userId, betId, status, opts) : mem.settleTrackedBet(userId, betId, status, opts));

// --- Prediction positions ---------------------------------------------------

export const createPredictionPosition = async (input: mem.CreatePredictionPositionInput) =>
  inPostgres() ? db.createPredictionPosition(input) : mem.createPredictionPosition(input);
export const listPredictionPositions = async (userId: string) =>
  inPostgres() ? db.listPredictionPositions(userId) : mem.listPredictionPositions(userId);
export const settleTrackedPredictionPosition = async (
  userId: string,
  positionId: string,
  status: PredictionPositionStatus,
  opts?: { closingPrice?: number }
) => (inPostgres() ? db.settleTrackedPredictionPosition(userId, positionId, status, opts) : mem.settleTrackedPredictionPosition(userId, positionId, status, opts));

// --- Alerts -----------------------------------------------------------------

export const createAlert = async (input: Omit<AlertDef, "id" | "createdAt" | "lastTriggeredAt" | "status">) =>
  inPostgres() ? db.createAlert(input) : mem.createAlert(input);
export const listAlerts = async (userId: string) => (inPostgres() ? db.listAlerts(userId) : mem.listAlerts(userId));
export const setAlertStatus = async (userId: string, alertId: string, status: AlertDef["status"]) =>
  inPostgres() ? db.setAlertStatus(userId, alertId, status) : mem.setAlertStatus(userId, alertId, status);
export const deleteAlert = async (userId: string, alertId: string) => (inPostgres() ? db.deleteAlert(userId, alertId) : mem.deleteAlert(userId, alertId));
export const listAllActiveAlerts = async () => (inPostgres() ? db.listAllActiveAlerts() : mem.listAllActiveAlerts());
export const markAlertTriggered = async (userId: string, alertId: string, at: string) =>
  inPostgres() ? db.markAlertTriggered(userId, alertId, at) : mem.markAlertTriggered(userId, alertId, at);
export const recordAlertEvent = async (userId: string, input: Omit<AlertFiredEvent, "id">) =>
  inPostgres() ? db.recordAlertEvent(userId, input) : mem.recordAlertEvent(userId, input);
export const listAlertEvents = async (userId: string) => (inPostgres() ? db.listAlertEvents(userId) : mem.listAlertEvents(userId));

// --- Watchlist --------------------------------------------------------------

export const addToWatchlist = async (userId: string, outcomeId: string) =>
  inPostgres() ? db.addToWatchlist(userId, outcomeId) : mem.addToWatchlist(userId, outcomeId);
export const removeFromWatchlist = async (userId: string, outcomeId: string) =>
  inPostgres() ? db.removeFromWatchlist(userId, outcomeId) : mem.removeFromWatchlist(userId, outcomeId);
export const listWatchlist = async (userId: string) => (inPostgres() ? db.listWatchlist(userId) : mem.listWatchlist(userId));

// --- Bankroll (Postgres half already existed in lib/db/queries.ts) ----------

export const getBankroll = async (userId: string): Promise<BankrollSettings | null> =>
  inPostgres() ? dbBankroll.getBankroll(userId) : mem.getBankroll(userId);
export const setBankroll = async (userId: string, input: { startingAmount: number; maxStakeFraction: number; kellySizingEnabled: boolean }) =>
  inPostgres() ? dbBankroll.setBankroll(userId, input) : mem.setBankroll(userId, input);
export const clearBankroll = async (userId: string) => (inPostgres() ? dbBankroll.clearBankroll(userId) : mem.clearBankroll(userId));

// --- AI explanation quota ---------------------------------------------------

export const getAiUsageToday = async (userId: string) => (inPostgres() ? db.getAiUsageToday(userId) : mem.getAiUsageToday(userId));
export const incrementAiUsage = async (userId: string) => (inPostgres() ? db.incrementAiUsage(userId) : mem.incrementAiUsage(userId));
