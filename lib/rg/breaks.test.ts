/** Break rules (responsible-gambling stage D, audit M15.04). Pure. */
import { describe, expect, it } from "vitest";
import { breakEnd, breakState, decideNewBreak, decideReturn, isBlocked, type BreakRow } from "./breaks";

const now = new Date("2026-12-07T12:00:00.000Z");
const at = (h: number) => new Date(now.getTime() + h * 3600_000);
const row = (kind: BreakRow["kind"], startH: number, endH: number | null): BreakRow => ({ kind, startsAt: at(startH).toISOString(), endsAt: endH === null ? null : at(endH).toISOString() });

describe("breakEnd", () => {
  it("computes each duration; permanent has no end", () => {
    expect(breakEnd("24h", now)).toBe("2026-12-08T12:00:00.000Z");
    expect(breakEnd("7d", now)).toBe("2026-12-14T12:00:00.000Z");
    expect(breakEnd("30d", now)).toBe("2027-01-06T12:00:00.000Z");
    expect(breakEnd("6m", now)).toBe("2027-06-07T12:00:00.000Z");
    expect(breakEnd("1y", now)).toBe("2027-12-07T12:00:00.000Z");
    expect(breakEnd("permanent", now)).toBeNull();
  });
});

describe("breakState", () => {
  it("none without rows; a cool-off applies until its end, then simply ends", () => {
    expect(breakState([], now)).toEqual({ status: "none" });
    const r = [row("cool_off", -1, 23)];
    expect(breakState(r, now)).toEqual({ status: "cool_off", endsAt: at(23).toISOString() });
    expect(breakState(r, at(23))).toEqual({ status: "none" });
  });

  it("self-exclusion wins over a cool-off; after it ends, access needs a return, which waits 24 hours", () => {
    const r = [row("cool_off", -1, 23), row("self_exclusion", -1, 100)];
    expect(breakState(r, now).status).toBe("self_exclusion");
    expect(breakState(r, at(100))).toEqual({ status: "return_required", endedAt: at(100).toISOString() });
    const back = decideReturn(r, at(150));
    expect(back.ok).toBe(true);
    const withReturn = [...r, (back as { row: BreakRow }).row];
    expect(breakState(withReturn, at(160))).toEqual({ status: "return_wait", endsAt: at(174).toISOString() });
    expect(breakState(withReturn, at(174))).toEqual({ status: "none" });
  });

  it("a permanent self-exclusion never ends; a carried-over one applies to a fresh account", () => {
    expect(breakState([row("self_exclusion", -1, null)], at(1e6))).toEqual({ status: "self_exclusion", endsAt: null });
    expect(breakState([], now, { endsAt: at(5).toISOString() })).toEqual({ status: "self_exclusion", endsAt: at(5).toISOString() });
    expect(breakState([], at(6), { endsAt: at(5).toISOString() }).status).toBe("return_required");
    expect(isBlocked(breakState([], now, { endsAt: null }))).toBe(true);
  });
});

describe("decideNewBreak", () => {
  it("rejects durations that don't belong to the kind", () => {
    expect(decideNewBreak([], "cool_off", "permanent", now).ok).toBe(false);
    expect(decideNewBreak([], "self_exclusion", "24h", now).ok).toBe(false);
  });

  it("can lengthen or strengthen, never shorten or weaken", () => {
    const cool = [row("cool_off", 0, 24 * 7)];
    expect(decideNewBreak(cool, "cool_off", "24h", now)).toMatchObject({ ok: false });
    expect(decideNewBreak(cool, "cool_off", "7d", now)).toMatchObject({ ok: false }); // same length
    expect(decideNewBreak(cool, "cool_off", "30d", now)).toMatchObject({ ok: true });
    expect(decideNewBreak(cool, "self_exclusion", "6m", now)).toMatchObject({ ok: true });
    const excl = [row("self_exclusion", 0, 24 * 365)];
    expect(decideNewBreak(excl, "cool_off", "30d", now)).toMatchObject({ ok: false });
    expect(decideNewBreak(excl, "self_exclusion", "6m", now)).toMatchObject({ ok: false });
    expect(decideNewBreak(excl, "self_exclusion", "permanent", now)).toMatchObject({ ok: true });
    expect(decideNewBreak([row("self_exclusion", 0, null)], "self_exclusion", "1y", now)).toMatchObject({ ok: false });
  });

  it("return is only possible after an ended self-exclusion", () => {
    expect(decideReturn([], now).ok).toBe(false);
    expect(decideReturn([row("cool_off", -50, -1)], now).ok).toBe(false);
    expect(decideReturn([row("self_exclusion", -50, 10)], now).ok).toBe(false);
  });
});
