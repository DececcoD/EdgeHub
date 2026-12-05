import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchScoreboard } from "./client";
import { EspnApiError } from "./types";

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

afterEach(() => {
  global.fetch = originalFetch;
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

function mockFetch(response: { ok: boolean; status: number; body: unknown; headers?: Record<string, string> }) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status,
    headers: new Headers(response.headers ?? {}),
    json: async () => response.body,
    text: async () => JSON.stringify(response.body)
  }) as unknown as typeof fetch;
}

describe("fetchScoreboard", () => {
  it("calls the league's scoreboard path with no API key", async () => {
    delete process.env.ESPN_API_BASE_URL;
    mockFetch({ ok: true, status: 200, body: { events: [] } });
    await fetchScoreboard("nhl", { date: "20261205" });
    const url = new URL((global.fetch as any).mock.calls[0][0] as string);
    expect(url.hostname).toBe("site.api.espn.com");
    expect(url.pathname).toBe("/apis/site/v2/sports/hockey/nhl/scoreboard");
    expect(url.searchParams.get("dates")).toBe("20261205");
    expect(url.searchParams.has("apiKey")).toBe(false);
  });

  it("throws EspnApiError with Retry-After parsed on a 429", async () => {
    mockFetch({ ok: false, status: 429, body: "slow down", headers: { "retry-after": "900" } });
    const err = await fetchScoreboard("nba").catch((e) => e);
    expect(err).toBeInstanceOf(EspnApiError);
    expect(err.status).toBe(429);
    expect(err.retryAfterSeconds).toBe(900);
  });

  it("treats a response with no events array as a provider failure, not an empty slate", async () => {
    mockFetch({ ok: true, status: 200, body: { leagues: [] } });
    await expect(fetchScoreboard("nfl")).rejects.toThrow(EspnApiError);
  });
});
