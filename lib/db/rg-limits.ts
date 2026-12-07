/** Postgres limits and limit events (responsible-gambling stage C, audit M15.02). */
import { prisma } from "./prisma";
import type { LimitKind, LimitPeriod, LimitSetting } from "../rg/limits";
import type { LimitEvent, LimitTrigger } from "../rg/types";

const num = (d: { toString(): string } | null) => (d === null ? null : Number(d.toString()));

export async function listLimitSettings(userId: string): Promise<LimitSetting[]> {
  const rows = await prisma.rgLimit.findMany({ where: { userId } });
  return rows.map((r) => ({
    kind: r.kind as LimitKind,
    period: r.period as LimitPeriod,
    amount: num(r.amount),
    pendingAmount: num(r.pendingAmount),
    pendingRemove: r.pendingRemove,
    pendingEffectiveAt: r.pendingEffectiveAt?.toISOString() ?? null
  }));
}

export async function saveLimitSetting(userId: string, s: LimitSetting): Promise<void> {
  const data = {
    amount: s.amount,
    pendingAmount: s.pendingAmount,
    pendingRemove: s.pendingRemove,
    pendingEffectiveAt: s.pendingEffectiveAt ? new Date(s.pendingEffectiveAt) : null
  };
  await prisma.rgLimit.upsert({
    where: { userId_kind_period: { userId, kind: s.kind, period: s.period } },
    create: { userId, kind: s.kind, period: s.period, ...data },
    update: data
  });
}

export async function recordLimitEvents(userId: string, events: Omit<LimitEvent, "id" | "createdAt">[]): Promise<LimitEvent[]> {
  const rows = await prisma.$transaction(
    events.map((e) =>
      prisma.rgLimitEvent.create({
        data: { userId, kind: e.kind, period: e.period, limitAmount: e.limitAmount, observedAmount: e.observedAmount, trigger: e.trigger, refId: e.refId }
      })
    )
  );
  return rows.map(toEvent);
}

export async function listLimitEvents(userId: string, take = 50): Promise<LimitEvent[]> {
  const rows = await prisma.rgLimitEvent.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take });
  return rows.map(toEvent);
}

function toEvent(r: { id: string; kind: string; period: string; limitAmount: { toString(): string }; observedAmount: { toString(): string }; trigger: string; refId: string | null; createdAt: Date }): LimitEvent {
  return {
    id: r.id,
    kind: r.kind as LimitKind,
    period: r.period as LimitPeriod,
    limitAmount: Number(r.limitAmount.toString()),
    observedAmount: Number(r.observedAmount.toString()),
    trigger: r.trigger as LimitTrigger,
    refId: r.refId,
    createdAt: r.createdAt.toISOString()
  };
}
