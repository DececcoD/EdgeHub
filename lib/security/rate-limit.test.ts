import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRateLimit } from "./rate-limit";

describe("checkRateLimit", () => {
  it("allows requests up to the limit within the window", () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(key, { limit: 5, windowSeconds: 60 }).allowed).toBe(true);
    }
  });

  it("blocks the request that exceeds the limit, with a positive retryAfterSeconds", () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 5; i++) checkRateLimit(key, { limit: 5, windowSeconds: 60 });
    const blocked = checkRateLimit(key, { limit: 5, windowSeconds: 60 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("tracks separate keys independently", () => {
    const keyA = `test-a-${Math.random()}`;
    const keyB = `test-b-${Math.random()}`;
    for (let i = 0; i < 5; i++) checkRateLimit(keyA, { limit: 5, windowSeconds: 60 });
    expect(checkRateLimit(keyA, { limit: 5, windowSeconds: 60 }).allowed).toBe(false);
    expect(checkRateLimit(keyB, { limit: 5, windowSeconds: 60 }).allowed).toBe(true);
  });
});

// --- Stage 5 (audit §7 #5): trusted client IP, route-wide ceiling, route coverage ---
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RATE_LIMITS, enforceRateLimit, getClientKey, resetRateLimits } from "./rate-limit";

const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/v1/tracker", { method: "POST", headers });

describe("getClientKey - which header is trusted", () => {
  const original = process.env.TRUSTED_CLIENT_IP_HEADER;
  afterEach(() => {
    if (original === undefined) delete process.env.TRUSTED_CLIENT_IP_HEADER;
    else process.env.TRUSTED_CLIENT_IP_HEADER = original;
  });

  it("with no trusted header configured (local dev), uses the first X-Forwarded-For value", () => {
    delete process.env.TRUSTED_CLIENT_IP_HEADER;
    expect(getClientKey(req({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe("203.0.113.5");
    expect(getClientKey(req())).toBe("unknown");
  });

  it("with TRUSTED_CLIENT_IP_HEADER=cf-connecting-ip, a forged X-Forwarded-For is ignored", () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = "CF-Connecting-IP";
    expect(getClientKey(req({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.2.3.4" }))).toBe("198.51.100.7");
    expect(getClientKey(req({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
  });

  it("with a trusted header configured but missing or junk, falls into one shared bucket (limits, never skips)", () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = "cf-connecting-ip";
    expect(getClientKey(req({ "x-forwarded-for": "1.2.3.4" }))).toBe("unknown");
    expect(getClientKey(req({ "cf-connecting-ip": "<script>" }))).toBe("unknown");
  });
});

describe("enforceRateLimit", () => {
  beforeEach(() => {
    delete process.env.TRUSTED_CLIENT_IP_HEADER;
    resetRateLimits();
  });

  it("returns a 429 with Retry-After and the API error shape once a client passes its limit", async () => {
    const { limit } = RATE_LIMITS.login;
    for (let i = 0; i < limit; i++) expect(enforceRateLimit(req({ "x-forwarded-for": "203.0.113.9" }), "login")).toBeNull();
    const blocked = enforceRateLimit(req({ "x-forwarded-for": "203.0.113.9" }), "login")!;
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    // another client is unaffected
    expect(enforceRateLimit(req({ "x-forwarded-for": "203.0.113.10" }), "login")).toBeNull();
  });

  it("a client forging a new IP on every request still hits the route-wide ceiling", () => {
    const { globalLimit } = RATE_LIMITS.login;
    let blocked = 0;
    for (let i = 0; i < globalLimit + 50; i++) {
      if (enforceRateLimit(req({ "x-forwarded-for": `10.0.${Math.floor(i / 256)}.${i % 256}` }), "login")) blocked += 1;
    }
    expect(blocked).toBe(50);
  });

  it("one client hammering a route cannot use up the ceiling and lock everyone else out", () => {
    const { globalLimit } = RATE_LIMITS.write;
    for (let i = 0; i < globalLimit * 2; i++) enforceRateLimit(req({ "x-forwarded-for": "203.0.113.66" }), "write");
    expect(enforceRateLimit(req({ "x-forwarded-for": "203.0.113.67" }), "write")).toBeNull();
  });

  it("routes have separate counters", () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) enforceRateLimit(req({ "x-forwarded-for": "203.0.113.1" }), "login");
    expect(enforceRateLimit(req({ "x-forwarded-for": "203.0.113.1" }), "login")).not.toBeNull();
    expect(enforceRateLimit(req({ "x-forwarded-for": "203.0.113.1" }), "signup")).toBeNull();
  });
});

describe("coverage: every state-changing API route is rate limited", () => {
  function routeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? routeFiles(p) : name === "route.ts" ? [p] : [];
    });
  }

  it("each POST/PUT/PATCH/DELETE handler under app/api/v1 and app/api/auth (except logout) starts with enforceRateLimit", () => {
    const files = [...routeFiles(join(process.cwd(), "app/api/v1")), ...routeFiles(join(process.cwd(), "app/api/auth"))].filter(
      (f) => !/logout/.test(f)
    );
    const unprotected: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      // first statement of the handler, skipping leading comment lines
      const handlers = [...src.matchAll(/export async function (POST|PUT|PATCH|DELETE)\([^)]*\)[^{]*\{\n((?:\s*\/\/[^\n]*\n)*)([^\n]*)/g)];
      for (const [, method, , firstStatement] of handlers) {
        if (!/enforceRateLimit\(request, "\w+"\)/.test(firstStatement!)) unprotected.push(`${method} ${f}`);
      }
    }
    expect(unprotected).toEqual([]);
    expect(files.length).toBeGreaterThan(15);
  });
});
