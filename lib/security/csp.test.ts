import { describe, expect, it } from "vitest";
// Next's own parser, the one that decides which nonce goes on the page's scripts
import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import { buildCsp, generateNonce } from "./csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("CSP (audit §7 #12)", () => {
  it("script-src allows only this request's nonce (and what it loads): no inline scripts, no eval", () => {
    const csp = buildCsp("abc123==", { sentry: false });
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(directive(csp, "script-src")).not.toContain("unsafe-inline");
  });

  it("keeps every other directive as strict as before", () => {
    const csp = buildCsp("n", { sentry: false });
    for (const d of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "connect-src 'self'", "img-src 'self' data:"]) {
      expect(csp.split("; ")).toContain(d);
    }
    expect(directive(buildCsp("n", { sentry: true }), "connect-src")).toBe("connect-src 'self' https://*.sentry.io");
  });

  it("nonces are fresh each time, and Next's own parser reads them back from the policy", () => {
    const nonces = new Set(Array.from({ length: 200 }, generateNonce));
    expect(nonces.size).toBe(200);
    for (const nonce of [...nonces].slice(0, 20)) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/); // 16 bytes, base64
      expect(getScriptNonceFromHeader(buildCsp(nonce, { sentry: false }))).toBe(nonce);
    }
  });
});
