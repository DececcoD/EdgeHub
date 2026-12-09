/**
 * The Content-Security-Policy, built per request around a fresh nonce
 * (audit §7 #12: script-src no longer allows inline scripts).
 *
 * Next.js reads the nonce from the *request's* Content-Security-Policy header
 * (node_modules/next/dist/server/app-render/app-render.js, via
 * getScriptNonceFromHeader) and puts it on every script it renders: its
 * inline RSC data, bootstrap scripts and metadata. middleware.ts sets the
 * policy on both the request and the response. 'strict-dynamic' lets those
 * trusted scripts load the app's own code-split chunks. A nonce baked into a
 * page at build time could never match, so every page renders per request
 * (app/layout.tsx).
 *
 * Runs in middleware (the edge runtime): Web Crypto and btoa only, no Buffer.
 */

/** 128 random bits, base64: the shape Next's nonce parser accepts (/^[A-Za-z0-9+/_-]+={0,2}$/). */
export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export function buildCsp(nonce: string, opts: { sentry: boolean }): string {
  return [
    "default-src 'self'",
    // no 'unsafe-inline', no 'unsafe-eval': only scripts carrying this request's nonce, and what they load
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    // inline styles stay allowed (React style attributes, next/font); finding #12 is about scripts
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    // Sentry's browser SDK posts errors to its ingest API; only allowed when a DSN is configured
    opts.sentry ? "connect-src 'self' https://*.sentry.io" : "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join("; ");
}
