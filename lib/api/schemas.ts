/**
 * Zod schemas for every API route that accepts a body (Section 14 QA
 * pass) - mirrors the union types in lib/types.ts exactly, so a route
 * schema and its downstream consumer can never quietly drift apart.
 */
import { z } from "zod";
import { JURISDICTION_CODES } from "../compliance/eligibility";
import { DEFAULT_MAX_BANKROLL_FRACTION } from "../calc/kelly";

export const leagueKeySchema = z.enum(["nfl", "nba", "mlb", "nhl"]);
export const sportsbookKeySchema = z.enum(["fanduel", "draftkings", "betmgm", "caesars"]);
export const marketTypeSchema = z.enum(["moneyline", "spread", "total"]);
export const oddsFormatSchema = z.enum(["american", "decimal"]);
export const planSchema = z.enum(["free", "pro", "elite"]);
export const alertConditionTypeSchema = z.enum(["odds_threshold", "edge_threshold", "book_spread", "movement", "start_reminder"]);
export const alertChannelSchema = z.enum(["in_app", "email"]);
export const alertStatusSchema = z.enum(["active", "paused", "expired"]);
export const betStatusSchema = z.enum(["open", "won", "lost", "push", "void", "partial_cash_out", "full_cash_out"]);

// Non-zero, per americanToDecimal()'s own InvalidOddsError contract - a
// 0 would have hit an uncaught throw (500) several calls downstream
// instead of a clean 400 here.
const americanOddsSchema = z.number().finite().refine((v) => v !== 0, "American odds cannot be 0");

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Email is required")
});

export const signupSchema = z.object({
  email: z.string().trim().email("A valid email is required"),
  oddsFormat: oddsFormatSchema.optional(),
  favoriteLeagues: z.array(leagueKeySchema).optional(),
  favoriteBooks: z.array(sportsbookKeySchema).optional(),
  timezone: z.string().optional()
});

export const updatePreferencesSchema = z.object({
  oddsFormat: oddsFormatSchema.optional(),
  favoriteLeagues: z.array(leagueKeySchema).optional(),
  favoriteBooks: z.array(sportsbookKeySchema).optional(),
  timezone: z.string().min(1).optional(),
  onboardedAt: z.string().datetime().nullable().optional()
});

export const updatePlanSchema = z.object({
  plan: planSchema
});

export const checkoutSchema = z.object({
  plan: z.enum(["pro", "elite"])
});

export const watchlistSchema = z.object({
  outcomeId: z.string().trim().min(1, "outcomeId is required")
});

export const createAlertSchema = z.object({
  subjectLabel: z.string().trim().min(1, "subjectLabel is required"),
  subjectType: z.enum(["outcome", "market"]),
  subjectId: z.string().optional(),
  conditionType: alertConditionTypeSchema,
  threshold: z.number().finite(),
  channel: alertChannelSchema.optional().default("in_app"),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/, "Expected HH:MM").optional().default("23:00"),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/, "Expected HH:MM").optional().default("07:00"),
  cooldownSeconds: z.number().int().nonnegative().optional().default(1800)
});

export const updateAlertStatusSchema = z.object({
  status: alertStatusSchema
});

export const createBetSchema = z.object({
  eventId: z.string().trim().min(1),
  eventLabel: z.string().trim().min(1),
  leagueKey: leagueKeySchema,
  marketType: marketTypeSchema,
  selectionLabel: z.string().trim().min(1),
  sportsbookKey: sportsbookKeySchema,
  placedAt: z.string().datetime().optional(),
  oddsAmerican: americanOddsSchema,
  stakeAmount: z.number().positive("stakeAmount must be greater than 0"),
  notes: z.string().optional(),
  /** Spread/total: the bettor's side and line (lib/tracker/bet-line.ts). Optional; checked against marketType in the route. */
  side: z.enum(["home", "away", "over", "under"]).nullable().optional(),
  line: z.number().finite().nullable().optional()
});

export const settleBetSchema = z.object({
  status: betStatusSchema,
  cashOutAmount: z.number().finite().optional(),
  cashOutStakePortion: z.number().min(0).max(1).optional(),
  closingDecimalOdds: z.number().positive().optional()
});

export const predictionMarketProviderSchema = z.enum(["kalshi", "polymarket"]);
export const predictionPositionStatusSchema = z.enum(["open", "won", "lost", "void"]);

export const createPredictionPositionSchema = z.object({
  provider: predictionMarketProviderSchema,
  providerMarketId: z.string().trim().min(1),
  marketTitle: z.string().trim().min(1),
  outcomeLabel: z.string().trim().min(1),
  entryPrice: z.number().min(0.01, "entryPrice must be greater than 0").max(0.99, "entryPrice must be less than 1"),
  stakeAmount: z.number().positive("stakeAmount must be greater than 0"),
  placedAt: z.string().datetime().optional(),
  notes: z.string().optional()
});

export const settlePredictionPositionSchema = z.object({
  status: predictionPositionStatusSchema,
  closingPrice: z.number().min(0).max(1).optional()
});

export const importCsvSchema = z.object({
  csv: z.string().trim().min(1, "csv text is required")
});

export const bankrollSchema = z.object({
  startingAmount: z.number().positive("Starting amount must be greater than 0"),
  maxStakeFraction: z
    .number()
    .min(0)
    .max(DEFAULT_MAX_BANKROLL_FRACTION, `Max stake cannot exceed ${DEFAULT_MAX_BANKROLL_FRACTION * 100}% of bankroll`)
    .optional()
    .default(DEFAULT_MAX_BANKROLL_FRACTION),
  kellySizingEnabled: z.boolean().optional().default(false)
});

// Responsible-gambling stage A (audit M15.01): the age/jurisdiction and
// policy confirmation. Both boxes must be ticked; literal(true) rejects false
// and missing alike. The jurisdiction is self-declared.
export const recordConsentSchema = z.object({
  jurisdiction: z.enum(JURISDICTION_CODES, { error: "Choose your state, or Outside the United States" }),
  ageConfirmed: z.literal(true, { error: "Confirm the age requirement" }),
  termsAccepted: z.literal(true, { error: "Agree to the Terms and Privacy Policy" }),
  source: z.enum(["signup", "gate"]).default("gate")
});

// Responsible-gambling stage B (audit M15.03): the user types their email to confirm.
export const deleteAccountSchema = z.object({
  confirmEmail: z.string().trim().min(1, "Type your account email to confirm")
});

// Responsible-gambling stage C (audit M15.02): one limit at a time; amount null removes it.
export const setLimitSchema = z.object({
  kind: z.enum(["stake", "loss"]),
  period: z.enum(["week", "month"]),
  amount: z.number().positive("A limit must be more than $0").max(1_000_000).multipleOf(0.01, "Use dollars and cents").nullable()
});

/** Responsible-gambling stage D (audit M15.04): start a break, or ask to come back after a self-exclusion ends. */
export const breakActionSchema = z.union([
  z.object({ action: z.literal("start"), kind: z.literal("cool_off"), duration: z.enum(["24h", "7d", "30d"]), confirm: z.literal(true) }),
  z.object({ action: z.literal("start"), kind: z.literal("self_exclusion"), duration: z.enum(["6m", "1y", "permanent"]), confirm: z.literal(true) }),
  z.object({ action: z.literal("return") })
]);

/** Deposits, withdrawals and fees (audit M12.04). Amount is positive; the sign comes from the type. */
export const cashMovementSchema = z.union([
  z.object({
    action: z.literal("add"),
    type: z.enum(["deposit", "withdrawal", "fee"]),
    amount: z.number().positive("Enter an amount above $0").max(1_000_000).multipleOf(0.01, "Use dollars and cents"),
    sportsbookKey: sportsbookKeySchema.nullable().optional(),
    effectiveAt: z.string().datetime().optional()
  }),
  z.object({ action: z.literal("reverse"), entryId: z.string().trim().min(1) })
]);
