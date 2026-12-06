/**
 * lib/user-activity.ts routing (sprint stage 6): USE_MOCK_DATA picks the store,
 * activityUserId() resolves the right user ID, and a Postgres failure is an
 * error - never a silent fall back to memory.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  listBets: vi.fn(async () => [{ id: "db-bet" }]),
  ensureUserForEmail: vi.fn(async (email: string) => `db-user-for-${email}`),
  getUserContact: vi.fn(async () => ({ email: "x@example.com", timezone: "America/New_York" })),
  listWatchlist: vi.fn(async () => {
    throw new Error("connection refused");
  })
}));
vi.mock("./db/user-activity", () => db);
vi.mock("./db/queries", () => ({ getBankroll: vi.fn(async () => null), setBankroll: vi.fn(), clearBankroll: vi.fn() }));

import { activityUserId, getUserContact, listBets, listWatchlist, userActivityStore } from "./user-activity";
import { ensureDemoUser } from "./auth/user-store";
import type { MockSession } from "./types";

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
  vi.clearAllMocks();
});

const session = (email: string): MockSession => ({
  userId: "user_7",
  email,
  plan: "free",
  role: "user",
  preferences: { oddsFormat: "american", favoriteLeagues: [], favoriteBooks: [], timezone: "America/Chicago", onboardedAt: null }
});

describe("mock data mode (default) - in memory, as before", () => {
  beforeEach(() => {
    delete process.env.USE_MOCK_DATA;
  });

  it("uses the in-memory store and the session's own ID", async () => {
    expect(userActivityStore()).toBe("memory");
    expect(await activityUserId(session("a@example.com"))).toBe("user_7");
    const demo = ensureDemoUser();
    expect((await listBets(demo.userId)).length).toBeGreaterThan(0); // seeded demo history still there
    expect(db.listBets).not.toHaveBeenCalled();
    expect(await getUserContact(demo.userId)).toEqual({ email: demo.email, timezone: demo.preferences.timezone });
  });
});

describe("real data mode - Postgres", () => {
  beforeEach(() => {
    process.env.USE_MOCK_DATA = "false";
  });

  it("routes to Postgres", async () => {
    expect(userActivityStore()).toBe("postgres");
    expect(await listBets("u1")).toEqual([{ id: "db-bet" }]);
    expect(db.listBets).toHaveBeenCalledWith("u1");
  });

  it("with Clerk, the session ID already is the users.id row", async () => {
    process.env.AUTH_PROVIDER = "clerk";
    expect(await activityUserId(session("clerk@example.com"))).toBe("user_7");
    expect(db.ensureUserForEmail).not.toHaveBeenCalled();
  });

  it("with mock auth, resolves (once) to a users row by email, carrying the timezone", async () => {
    process.env.AUTH_PROVIDER = "mock";
    expect(await activityUserId(session("Local@Example.com"))).toBe("db-user-for-local@example.com");
    expect(await activityUserId(session("local@example.com"))).toBe("db-user-for-local@example.com");
    expect(db.ensureUserForEmail).toHaveBeenCalledTimes(1);
    expect(db.ensureUserForEmail).toHaveBeenCalledWith("local@example.com", "America/Chicago");
  });

  it("a database error surfaces - no silent fall back to the in-memory store", async () => {
    await expect(listWatchlist("u1")).rejects.toThrow("connection refused");
  });
});
