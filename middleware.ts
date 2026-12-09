/**
 * Route protection - only active in real-auth mode. In mock mode this is a
 * pure pass-through: getSessionOrDemo()'s demo-account fallback is what
 * makes every screen viewable pre-signup there, and Clerk's middleware
 * would have nothing to check (no real session ever exists in mock mode).
 *
 * Also where CSP is applied (lib/security/csp.ts). Each request gets a fresh
 * nonce; script-src allows only scripts carrying it (audit §7 #12, 2026-12-08).
 * An earlier attempt (Section 14 QA pass) broke the pages Next pre-built at
 * build time, whose nonce could never match the request's, and settled for
 * 'unsafe-inline'. Every page now renders per request (app/layout.tsx), the
 * founder's decision of 2026-12-08: strict everywhere, at the cost of static
 * HTML for ten public pages. See DECISIONS.md.
 */
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { buildCsp, generateNonce } from "./lib/security/csp";

const IS_CLERK = process.env.AUTH_PROVIDER === "clerk";

// Everything under (app) plus the account-scoped v1 API routes require a
// signed-in user. Public marketing pages, auth pages, and the Clerk webhook
// itself must stay reachable without a session.
// lib/security/route-protection.test.ts checks that every app/(app) page is in this list.
const PROTECTED_ROUTE_PATTERNS = [
  "/dashboard(.*)",
  "/markets(.*)",
  "/opportunities(.*)",
  "/predictions(.*)", // was missing: signed-out visitors got a server error instead of a sign-in redirect (audit §7 #11)
  "/analyzer(.*)",
  "/tracker(.*)",
  "/portfolio(.*)",
  "/alerts(.*)",
  "/learn(.*)",
  "/account(.*)",
  "/break(.*)", // RG stage D: shown while a cool-off or self-exclusion applies
  "/admin(.*)",
  "/eligibility(.*)", // the consent gate (app/(gate)); needs a session but is outside app/(app)
  "/api/v1(.*)"
];
const isProtectedRoute = createRouteMatcher(PROTECTED_ROUTE_PATTERNS);

// Sentry's browser SDK (instrumentation-client.ts) posts events straight to
// their ingest API; connect-src allows it only when a DSN is configured.
const SENTRY = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

/**
 * Continue with a fresh nonce: the policy goes on the request, where Next
 * (and ClerkProvider) read the nonce for the scripts they render, and on the
 * response, where the browser enforces it.
 */
function nextWithCsp(req: NextRequest): NextResponse {
  const nonce = generateNonce();
  const csp = buildCsp(nonce, { sentry: SENTRY });
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

const clerkAuthMiddleware = clerkMiddleware(async (auth, req) => {
  if (isProtectedRoute(req)) await auth.protect();
  return nextWithCsp(req);
});

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  if (!IS_CLERK) return nextWithCsp(req);
  return clerkAuthMiddleware(req, event);
}

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)"]
};
