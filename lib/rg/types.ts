import type { LimitKind, LimitPeriod } from "./limits";

export type LimitTrigger = "bet_logged" | "position_logged" | "bet_settled" | "position_settled" | "bets_imported" | "auto_settled";

export interface LimitEvent {
  id: string;
  kind: LimitKind;
  period: LimitPeriod;
  limitAmount: number;
  observedAmount: number;
  trigger: LimitTrigger;
  refId: string | null;
  createdAt: string;
}
