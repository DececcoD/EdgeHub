/** In-memory limits and limit events (mock data mode). Real data mode uses lib/db/rg-limits.ts. */
import type { LimitSetting } from "../rg/limits";
import type { LimitEvent } from "../rg/types";

const settingsByUser = new Map<string, LimitSetting[]>();
const eventsByUser = new Map<string, LimitEvent[]>();
let seq = 1;

export function listLimitSettings(userId: string): LimitSetting[] {
  return (settingsByUser.get(userId) ?? []).map((s) => ({ ...s }));
}

export function saveLimitSetting(userId: string, setting: LimitSetting): void {
  const rest = (settingsByUser.get(userId) ?? []).filter((s) => !(s.kind === setting.kind && s.period === setting.period));
  settingsByUser.set(userId, [...rest, { ...setting }]);
}

export function recordLimitEvents(userId: string, events: Omit<LimitEvent, "id" | "createdAt">[]): LimitEvent[] {
  const at = new Date().toISOString();
  const rows = events.map((e) => ({ ...e, id: `limit_evt_${(seq++).toString(36)}`, createdAt: at }));
  eventsByUser.set(userId, [...(eventsByUser.get(userId) ?? []), ...rows]);
  return rows;
}

export function listLimitEvents(userId: string): LimitEvent[] {
  return [...(eventsByUser.get(userId) ?? [])].reverse();
}

export function deleteLimitData(userId: string): { limits: number; limitEvents: number } {
  const counts = { limits: settingsByUser.get(userId)?.length ?? 0, limitEvents: eventsByUser.get(userId)?.length ?? 0 };
  settingsByUser.delete(userId);
  eventsByUser.delete(userId);
  return counts;
}
