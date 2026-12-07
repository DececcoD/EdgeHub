/**
 * Breaks in the mock prototype (memory stores) - responsible-gambling stage D,
 * audit M15.04. Postgres: lib/db/rg-breaks.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { carryExclusionBeforeDeletion, getBreakState, requestReturn, startBreak } from "./break-service";
import { deleteAccount, exportAccount } from "../account/account";
import { createUser, ensureDemoUser } from "../auth/user-store";
import type { MockSession } from "../types";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.USE_MOCK_DATA;
  delete process.env.AUTH_PROVIDER;
  delete process.env.EXCLUSION_HASH_KEY;
});
afterEach(() => {
  process.env = { ...env };
});

const toSession = (u: ReturnType<typeof createUser>): MockSession => ({ userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences });
let n = 0;
const newSession = (email = `breaks-${++n}-${Date.now()}@example.com`) => toSession(createUser(email));

describe("breaks (memory)", () => {
  it("a cool-off starts, applies, can be lengthened but not shortened, and is exported", async () => {
    const s = newSession();
    expect(await getBreakState(s)).toEqual({ status: "none" });
    expect(await startBreak(s, "cool_off", "7d")).toMatchObject({ ok: true, state: { status: "cool_off" } });
    expect(await startBreak(s, "cool_off", "24h")).toMatchObject({ ok: false, code: "BREAK_NOT_ALLOWED" });
    expect(await startBreak(s, "cool_off", "30d")).toMatchObject({ ok: true });
    expect((await exportAccount(s)).breaks).toHaveLength(2);
  });

  it("the shared demo account can't take a break", async () => {
    const d = ensureDemoUser();
    expect(await startBreak(toSession(d), "cool_off", "24h")).toMatchObject({ ok: false, code: "DEMO_ACCOUNT" });
  });

  it("deleting a self-excluded account keeps the exclusion for the same email, and only that email", async () => {
    const email = `excluded-${Date.now()}@example.com`;
    const s = newSession(email);
    await startBreak(s, "self_exclusion", "1y");
    const del = await deleteAccount(s, email);
    expect(del).toMatchObject({ ok: true, deleted: { breaks: 1 } });

    const again = newSession(email.toUpperCase()); // same email, different case
    expect(again.userId).not.toBe(s.userId);
    expect(await getBreakState(again)).toMatchObject({ status: "self_exclusion" });
    expect(await getBreakState(newSession())).toEqual({ status: "none" });
  });

  it("a cool-off is not carried over by deletion; nothing is kept", async () => {
    const s = newSession();
    await startBreak(s, "cool_off", "30d");
    expect(await carryExclusionBeforeDeletion(s.userId, s.email)).toEqual({ ok: true, carried: false });
  });

  it("the email hash is keyed, case-insensitive, and absent in real data mode without a key", async () => {
    const { emailHash } = await import("./break-service");
    process.env.USE_MOCK_DATA = "false";
    expect(emailHash("a@example.com")).toBeNull();
    process.env.EXCLUSION_HASH_KEY = "key-one";
    const h = emailHash("A@Example.com ")!;
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(emailHash("a@example.com")).toBe(h);
    expect(h).not.toContain("example");
    process.env.EXCLUSION_HASH_KEY = "key-two";
    expect(emailHash("a@example.com")).not.toBe(h);
  });

  it("returning is refused while excluded", async () => {
    const s = newSession();
    await startBreak(s, "self_exclusion", "6m");
    expect(await requestReturn(s)).toMatchObject({ ok: false, code: "RETURN_NOT_ALLOWED" });
  });
});
