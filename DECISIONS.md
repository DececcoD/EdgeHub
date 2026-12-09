# Founder Decision Log

Mirrors the PRD's own Decision Log format (Section 16.2, "Founder Decisions Required Before Sprint 1"). Update the **Status** column as each item resolves - nothing in Phase 1 (real ingestion pipeline, real auth/billing) should start against an item still marked Open.

**Phase 1 progress note (2026-09-20):** the odds-data swap (write side + read side) is now fully built - `lib/providers/the-odds-api/` + `lib/ingest/` write to Postgres (`npm run ingest`), `lib/db/queries.ts` reads from it, and every screen/route goes through `lib/data-source.ts`'s `USE_MOCK_DATA` switch. It's ready to activate the moment item 2 below resolves and a real `DATABASE_URL` exists; it does not require items 1/3-8 to be resolved first. Verified via full test suite (84 tests), a clean production build, and a full Playwright smoke test confirming the refactor didn't change the running app's behavior in mock mode (the default) - the Postgres path itself has no live database to integration-test against in this environment. Also closed three real schema gaps found along the way: `prisma/seed.ts` was referenced in `package.json` but never existed; `CurrentOdds.snapshotId` and `EventParticipant.teamId` were plain columns instead of real Prisma relations, which would have silently blocked any typed join.

**Phase 1 progress note (2026-09-20, auth):** real Clerk integration is also built - middleware, session resolution, webhook-based user sync, and full custom sign-up/sign-in flows matching the existing UX (not Clerk's generic prebuilt components). Set `AUTH_PROVIDER=clerk` + `NEXT_PUBLIC_AUTH_PROVIDER=clerk` plus real keys to activate; see the README's "Real auth (Clerk)" section for the full picture, including one real constraint worth knowing now: this pins to `@clerk/nextjs@6.39.7` rather than the current major, because the latest Clerk requires Next.js 15+/16+ and this project is on Next 14 - upgrading the framework as a side effect of adding auth would have been a much bigger change than asked for. That version uses Clerk's pre-"Core 3" API, verified directly against the installed package's types rather than assumed from training knowledge (which would have produced code against the wrong, newer API - Clerk shipped that redesign in March 2026, after this model's training cutoff).

**Phase 1 progress note (2026-09-20, billing):** real Stripe Checkout/Portal/webhook integration is also built - `lib/billing/checkout.ts`, `app/api/webhooks/stripe/`, and the two client-triggered routes at `app/api/v1/account/{checkout,billing-portal}`. Set `BILLING_PROVIDER=stripe` + `NEXT_PUBLIC_BILLING_PROVIDER=stripe` plus real Stripe keys/price IDs to activate; see the README's "Real billing (Stripe)" section. Same security shape as the auth work: the Stripe webhook is the *only* writer of `plan` once real billing is on - the direct PATCH route now returns 403 in that mode, so a user can never grant themselves a paid plan without Stripe actually confirming payment. One real API detail caught by checking installed SDK types rather than trained knowledge: `current_period_end` isn't on the top-level `Subscription` object in the installed `stripe` package version, it's on `subscription.items.data[0]` - reading it from the wrong place would have been a silent bug, not a type error. Verified via the full test suite (84 tests, unchanged), a clean production build (both new routes registered), and a Playwright smoke test confirming mock mode's plan-switching UI and behavior are completely unchanged; not integration-tested against a real Stripe account, since there's no way to create one or receive live webhooks in this environment.

**Phase 1 progress note (2026-09-20, architectural gap closure):** with all three mock->real infra swaps (odds ingestion, auth, billing) done, closed the three known gaps flagged in the README's "Known gaps" section rather than starting a new integration. (1) `ConsensusSnapshot`/`OpportunitySnapshot` are now persisted as an append-only lineage/audit trail after every ingestion run (`lib/ingest/recompute.ts`), reusing `lib/db/queries.ts`'s already-tested `getAllMarketViewsWithScores()` as the single source of truth rather than a second, drift-prone implementation of the same math - the live read path still recomputes at read time by design, since that's always at least as fresh as the newest snapshot; wiring reads to consume snapshots instead is a further perf optimization, not attempted here. (2) The admin console's "Provider health" panel now queries the real `ProviderHealth` table in real mode instead of showing a static placeholder - the ingestion pipeline was already writing to that table, nothing was reading it back. (3) Fixed the three plain-column Prisma fields (`SourceEntity.providerId`, `Outcome.participantId`, `Event.venueId`) into real `@relation`s. Verified via full test suite (84 tests, unchanged), clean production build, and two Playwright smoke tests (plan-switching still unchanged; the admin page's new provider-health table renders correctly in mock mode with zero console/HTTP errors) - at the time this note was written, the recompute step itself had never run against a live database in this environment; that changed the next day, see below.

**Phase 1 progress note (2026-09-21, real-time push):** replaced the "Simulate market tick" button's single-tab-only refresh with real cross-tab/cross-client push. `lib/realtime/bus.ts` is a pub/sub abstraction - an in-process `EventEmitter` by default, or Redis pub/sub when `REDIS_URL` is set (the only way to bridge separate processes, which the ingestion CLI and the web server always are). `app/api/v1/stream/route.ts` exposes it to browsers as Server-Sent Events rather than WebSockets - deliberate: this is a one-directional server->browser push, SSE is a plain streamed Route Handler with no custom server or `ws` upgrade handling needed, and WebSockets would have bought nothing for a use case that never sends client->server messages. Got a genuine live test rather than type-checking alone: a real two-tab Playwright run confirmed clicking the tick button in one tab auto-refreshes a second, completely untouched tab (tick-flash highlights included) within seconds; separately, spun up a temporary Redis container and confirmed a genuinely separate Node process publishing was received by the running web server's SSE stream, validating the cross-process path real ingestion will need. One real bug this caught: the SSE route didn't flush any bytes - not even headers - until either a tick happened or the first 20-second heartbeat fired, so the browser's `EventSource` could sit in "connecting" for up to 20s with nothing wrong; fixed by enqueueing an immediate comment on stream open. Not yet wired: `scripts/ingest.ts` publishes after every real run, but that only reaches anyone when `REDIS_URL` is set - undocumented and unset, it's a harmless no-op.

**Phase 1 progress note (2026-09-21, alert evaluation):** closed a real functional gap found while looking for the next piece of work: Alerts (one of the 9 core PRD screens) was pure CRUD - `AlertDef`/`AlertEvent` existed in the schema but nothing anywhere ever checked whether a condition was met. `lib/alerts/evaluate.ts` now runs on every odds tick and evaluates all 5 condition types the create-alert form actually exposes (odds/edge/spread/movement/start-reminder) against real market state, respecting cooldown and quiet hours. Reuses the real-time push infrastructure from the previous note: a fired alert publishes a new `alert_fired` event type on `lib/realtime/bus.ts`, shown as a toast and logged to a new "Recent triggers" panel on the Alerts page. Caught a real privacy issue while building this: `alert_fired` carries one user's private content, unlike the public `odds_tick` - the SSE route now resolves the requesting session and filters by `userId` before forwarding, which it didn't need to do before this. Also fixed a real, separate bug found along the way: the two seeded demo alerts pointed at placeholder outcome IDs (`seed_outcome_1`/`seed_outcome_2`) that never resolved to anything, so they could never have fired even once evaluation existed - now point at real outcome IDs with thresholds set just under their real current values. Live-tested end to end with a two-tab Playwright run (create alert via API with quiet hours explicitly disabled, trigger a tick from tab A, confirm the toast and Recent-triggers update on an untouched tab B) - which incidentally also demonstrated quiet hours working correctly, since it happened to run inside the default 23:00-07:00 window and the two seeded alerts correctly stayed silent while the test alert (quiet hours disabled) fired. Added 5 new unit tests (`lib/alerts/evaluate.test.ts`); one initially failed for a real reason worth recording - the test read the wall clock directly and happened to run inside quiet hours, so nothing fired. Fixed by giving `evaluateAlerts()` an explicit `now` parameter (matching the pattern `computeFreshness()` already established elsewhere in this codebase) rather than reading `Date.now()` internally. **Known gap, stated plainly:** evaluation only runs for ticks that happen in the same process as the web server - a tick from a separate ingestion CLI process via Redis is relayed to browsers but doesn't trigger evaluation, since alerts live in the web server process's own memory and nothing currently reacts to the bus server-side beyond relaying to the SSE route.

**Phase 1 progress note (2026-09-21, deployment/ops):** added `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, a `GET /api/health` endpoint, and `DEPLOYMENT.md`. Unlike every other "real mode" path in this project, this one got an actual live test, not just type-checking: Docker Desktop was started in this environment and a real `docker compose build && up` ran a real second Postgres container alongside the app. That surfaced and fixed two genuine bugs neither type-checking nor the mock-mode test suite could have caught: (1) `node:20-slim` ships no OpenSSL at all, so Prisma's binary-target detection silently guessed wrong (`debian-openssl-1.1.x` instead of the `3.0.x` this image actually has) - harmless in mock mode since it never queries, but would have hard-failed the instant real mode ran its first query; fixed by installing `openssl` in the Dockerfile's `deps` and `runner` stages. (2) `prisma/migrations/` didn't exist anywhere in this repo - `migrate deploy` (the production-safe command `DEPLOYMENT.md` tells you to run) only *applies* existing migration files, it never generates them from schema.prisma, so it would have silently no-op'd against an empty database forever. Fixed by running `prisma migrate dev --name init` for real against the compose Postgres, generating and committing the actual initial migration (`prisma/migrations/20260921040125_init/`). With that real, migrated, seeded database up, also ran a second container with `USE_MOCK_DATA=false` against it - `/api/health` returned `{"status":"ok","mode":"real"}` (a real `SELECT 1` succeeding) and `/dashboard`/`/markets`/`/admin` all returned 200 - the first time `lib/db/queries.ts`'s real read path has ever executed against an actual Postgres instance in this project's history, not merely type-checked. `persistDerivedSnapshots()` from the prior day's note also ran directly against that same database and returned cleanly. Still never run against a real *cloud* Postgres, a pushed CI run, or Clerk/Stripe/The Odds API - those need real external accounts/infrastructure this environment can't provide.

**Phase 1 progress note (2026-09-22, admin RBAC/MFA):** closed the last explicitly-flagged gap in the README - the admin console had zero access control, just an on-page notice. `lib/auth/require-admin.ts` now enforces two independent checks: RBAC (`session.role === "admin"`, an app-level concept added to `User`/`MockSession`, not a Clerk Organization role, works in both mock and real mode, never self-service - the seeded demo account is the one mock-mode exception) and, in real Clerk mode only, MFA via `auth.protect({ reverification: "strict_mfa" })`. That exact API shape was verified directly against the installed Clerk SDK's type definitions, not assumed - an earlier attempt using `{ reverification: "multi_factor" }` failed to type-check, because `"multi_factor"` is a `SessionVerificationLevel` (valid only inside the nested `{ level, afterMinutes }` object form), while the bare-string shorthand `reverification` actually accepts is `SessionVerificationTypes = 'strict_mfa' | 'strict' | 'moderate' | 'lax'`. Live-tested in mock mode with a Playwright run: the demo account still reaches `/admin` (200, full panel), while a freshly signed-up account - `role` defaulting to `"user"` - gets a real 404. Added 2 new unit tests confirming those role defaults (91 total passing). **Where the "actually verified" streak broke:** the new `role` column needed a migration, but Docker's daemon was stuck (multiple duplicate processes, unresponsive to `docker info`/`docker ps`) when this was built - unlike every migration before it, `prisma/migrations/20260922014747_add_user_role/` was hand-written to match Prisma's own generated conventions (cross-checked against the previously live-verified init migration's exact style) rather than generated and applied against a real database. Stated plainly in DEPLOYMENT.md as a real, one-time exception to the pattern, not glossed over.

**Phase 1 progress note (2026-09-22, ingestion circuit breaker):** closed Section 11.2's circuit breaker, previously a no-op that unconditionally set `circuitBreakerOpen: false` on every failed run regardless of history - a genuinely broken/rate-limited provider would have been hammered with a fresh request every single run, forever. `lib/ingest/circuit-breaker.ts` implements the standard closed->open->half-open->closed shape: 3 consecutive failures opens it, a 5-minute cooldown gates a half-open trial, success closes it and resets the count, a failed trial re-opens with a fresh cooldown. `ingestLeague()` now checks `shouldSkip()` before ever calling `fetchOdds()` - a skipped run gets its own `IngestionRun` row (`status: "skipped"`) rather than being silently absorbed. Added a `consecutiveFailures` column to `ProviderHealth`, surfaced on the admin console's Provider Health table alongside the existing circuit-breaker state. Added 5 unit tests against a fake-Prisma (matching `lib/ingest/identity.test.ts`'s established pattern) - 96 total passing. **Also used this pass to close the previous day's disclosed gap**: Docker's daemon had been stuck when the admin RBAC/MFA migration was hand-written; it was cleanly restarted (stray duplicate processes killed, relaunched) here, and a fresh Postgres container's `prisma migrate deploy` applied *both* pending migrations - the hand-written `add_user_role` one included - cleanly in one run, retroactively confirming that hand-written SQL was correct. The new circuit-breaker migration (`consecutiveFailures`) was then generated and applied for real the normal way. Went further than the unit tests too: exercised the real Prisma queries directly against that database (forced 3 failures, confirmed the real `ProviderHealth` row and `shouldSkip()`'s real-query result matched the fake-Prisma tests exactly; backdated `updatedAt` to prove the half-open transition; called `ingestLeague()` itself with the breaker forced open and no `ODDS_PROVIDER_API_KEY` set, confirming it returned cleanly instead of throwing a config error - proof it skipped before ever attempting to reach the provider, not just that it reported skipping).

**Phase 1 progress note (2026-09-22, cross-process alert evaluation):** closed the last remaining item on the known-gaps list - a real ingestion tick (via Redis, a separate CLI process) was relayed to browsers by the SSE route but never triggered alert evaluation server-side, since only the local "Simulate market tick" route called `evaluateAlerts()` directly. The fix that actually works, found the hard way: the first attempt used `instrumentation.ts`, Next's official one-time server-startup hook - the obviously-correct-looking place. It silently didn't work. A real multi-process Redis test (not a guess) proved why: `instrumentation.ts` compiles into its own isolated bundle that does not share a module singleton with route handlers, even within the same running Node.js process - a subscription set up there never received events a route handler's `realtimeBus.publish()` published. Enabling `instrumentationHook` also broke the production build outright in a second, unrelated way: Next compiles `instrumentation.ts` for the Edge runtime too (unconditionally, no per-runtime opt-out in this Next 14.x version), which pulled `ioredis` (Node-only builtins) into that Edge bundle and failed to resolve `net`/`dns`/`crypto`/`stream` - required a `next.config.mjs` `webpack()` override aliasing `ioredis` to `false` for the edge runtime as a workaround, which then became moot once `instrumentation.ts` was abandoned. The actual fix: `lib/alerts/tick-listener.ts`'s `subscribeAlertsToTicks()` is called at **module scope** inside `app/api/v1/stream/route.ts` (not instrumentation.ts) - proven to share module state with other route handlers, since that's the exact mechanism real-time push already relies on, and every authenticated page loads that route via `live-indicator.tsx`'s `EventSource` connection anyway. The old direct `evaluateAlerts()` call in `app/api/v1/simulate-tick/route.ts` was removed to avoid double-evaluating local ticks once the central listener also reacts to them. Live-verified for both paths with real infrastructure, not just unit tests: a two-tab Playwright run confirmed the local path; separately, a genuinely external Node process (via a real Redis container, mimicking the ingestion CLI) published a tick, and a connected browser's alert fired from that remote publish - the exact scenario the gap was about.

**Phase 1 progress note (2026-09-22, accessibility/security/performance QA pass, Section 14):** the last item on the known-gaps list. Ran `@axe-core/playwright` against all 20 routes tagged for WCAG 2.0/2.1/2.2 AA - found exactly one violation class (`color-contrast`) on every screen but the pure-marketing pages: the accent palette (signal/caution/risk/info) measured 1.82-3.82:1 as text, all failing AA's 4.5:1 threshold. Fixed by adding a separate darker `-text` variant of each color specifically for text usage, leaving the vibrant DEFAULTs untouched for decorative use (the freshness-pulse dot is this app's stated signature element - changing it for a contrast rule that doesn't apply to decorative fills would have been the wrong trade). Re-audited after the fix: zero violations across every page, verified for real, not assumed. Security: added headers this app had none of (CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, HSTS), fixed the session cookie missing `Secure`, and added rate limiting to login/signup (previously completely unprotected against scripted brute-force/enumeration). The CSP work is the most interesting finding of this pass: tried Next's documented per-request-nonce mechanism for `script-src` first, verified via reading the installed Next version's actual source that it does wire a nonce through the full render pipeline - but it broke live anyway, because several routes in this app are statically generated at build time, and a nonce baked into HTML at build time can never match a fresh per-request nonce from middleware. That's a real, documented Next.js limitation of nonces vs. static optimization, discovered by testing rather than assumed from docs; forcing every static page dynamic just to support it would have traded away real performance for a property this specific app (no `dangerouslySetInnerHTML` anywhere) has low residual risk for. Settled on `'unsafe-inline'` for script-src, keeping every other CSP directive strict - live-verified across all 20 routes plus real interaction with zero CSP violations. Also fixed a latent bug found along the way: the unused `danger` button variant had the identical contrast problem the text-color audit caught elsewhere. Reviewed and deliberately left as documented scope boundaries rather than fixed: no `zod` validation on most API routes (no injection risk found, Prisma parameterizes everything - a robustness gap, not a security one) and the `notesEncrypted` schema field that implies encryption never implemented (no live code path to fix, since Tracker has never been wired to real Postgres). Performance: reviewed and found no action needed - zero images anywhere in the app, fonts already optimized via `next/font`, and the hot read path is a single batched query, not N+1.

**Phase 1 progress note (2026-09-22, zod input validation):** closed the last item flagged in the Section 14 QA pass. Every API route that accepts a body now goes through `lib/api/error.ts`'s new `parseBody()` against a real schema in `lib/api/schemas.ts`, replacing ad-hoc field-presence checks (or, in two real cases, no validation at all). Worst offender found: `app/api/v1/account/preferences/route.ts` cast an unvalidated body straight to `any` on both the mock and real (Clerk) code paths - a client could send `favoriteLeagues` as a non-array and every downstream `.map()` on it would throw. Second worst: `app/api/v1/alerts/route.ts` never validated `conditionType` against the 5 real values, so a typo'd condition would silently create an alert that could never evaluate, forever - not a crash, just a permanently-broken alert with no error anywhere. Several routes also did `Number(body.field)` with no NaN check, letting bad numeric input propagate as `NaN` through every downstream calculation instead of failing at the boundary where it actually entered - `lib/api/schemas.ts`'s `americanOddsSchema` specifically rejects `0` too, matching `americanToDecimal()`'s own `InvalidOddsError` contract, which would otherwise have been an uncaught 500 several calls downstream. Live-verified end to end, not just type-checked: fired the exact payload shapes real client forms send (preferences, create-alert, create-bet, settle-bet, watchlist, CSV import) at all 11 updated routes through a running server - all succeeded - then fired 3 deliberately invalid payloads (bogus `conditionType`, bogus league key, `oddsAmerican: 0`) and confirmed each got a clean 400 instead of a 500 or silent corruption. 5 new unit tests added for the `parseBody()` helper itself (104 total passing).

**Phase 1 progress note (2026-09-23, git + GitHub + first real CI run):** initialized this repo (it had never been under version control), pushed it to a private GitHub repo, and fixed a default-branch mismatch (`git init` defaults to `master` locally; GitHub's convention is `main`, which `.github/workflows/ci.yml` was already written for - renamed the branch, switched GitHub's default, deleted the stale `master`). Checked the resulting CI run via GitHub's API rather than assuming it passed just because it existed: **it failed**, on the `lint` step. Real root cause, not a flake: ESLint had never actually been configured for this project - neither `eslint` nor `eslint-config-next` were even installed, and `next lint` was hitting its interactive first-run setup wizard, which just hangs/fails non-interactively in CI. This had been invisible all session because every verification pass used `tsc --noEmit` directly, never `npm run lint`. Fixed by installing `eslint@8` + `eslint-config-next@14.2.35` (Next 14's own "Strict" preset needs ESLint 8's classic config format, not 9's flat config) and adding `.eslintrc.json` directly rather than answering the interactive prompt. That surfaced 24 real `react/no-unescaped-entities` errors across 11 files - raw `'`/`"` inside JSX text, mostly this project's own quoted phrases ("lock," "vig") and contractions ("sportsbook's") - fixed by replacing them with `&apos;`/`&quot;` throughout, not by disabling the rule. Verified the fix renders correctly, not just that it type-checks: checked the actual served HTML for one of the fixed pages and confirmed the browser-facing markup is the correctly escaped form. `npm run lint` passes cleanly now, and the full CI sequence (lint → typecheck → test → build) passes locally end to end - a genuine gap in this project's own tooling that only surfaced because CI actually got exercised for the first time, exactly the kind of thing type-checking alone can't catch.

**Phase 1 progress note (2026-09-23, bankroll input feature):** closed a real gap surfaced while explaining item 6 above: the bankroll "policy" was previously described as "built" when in fact only the pure Kelly-sizing math (`lib/calc/kelly.ts`) existed - there was no UI, no data storage, and no way for a user to ever set a bankroll. Built the actual feature: `BankrollSettings` type + `getBankroll`/`setBankroll`/`clearBankroll` in `lib/mock/user-data.ts` (mock-only, same scope boundary as tracker/alerts/watchlist - Prisma's `Bankroll` model exists but stays unwired), a `bankrollSchema` in `lib/api/schemas.ts` that enforces the mandatory 2%-of-bankroll ceiling at the validation boundary (not just inside `suggestStake()`), `app/api/v1/account/bankroll/route.ts` (GET/PATCH/DELETE), an Account settings panel (`components/account/bankroll-form.tsx`), and a "Suggested stake size" panel on the Analyzer detail page gated on both a bankroll being set *and* the Kelly-sizing toggle being explicitly on - off by default per the PRD's safety requirement that this must be opt-in guidance, never an instruction. Live-verified end to end against a running production build: GET/PATCH/DELETE all exercised via curl including validation (a >2% max-stake request correctly rejected, not silently clamped), and the Analyzer page checked in all three states - no bankroll set, bankroll set with sizing off, and sizing on (confirmed the served HTML shows Full Kelly/Quarter Kelly/capped suggestion figures matching `suggestStake()`'s contract). 4 new unit tests added (108 total passing).

**Phase 1 progress note (2026-09-23, end-to-end test suite):** with the Phase 0/1 feature backlog closed, the next real gap was process, not a feature: every pass this session verified its own work with a one-off Playwright script written, run, and discarded - nothing was kept as a repeatable regression check. Added `e2e/` (50 specs) + `playwright.config.ts`, wired into CI as a new `e2e` job. Covers route-level smoke checks, the mock auth round trip, tracker/watchlist/alerts CRUD, the bankroll feature's three gated states, admin RBAC, a full WCAG 2.2 AA axe-core scan across all 20 routes (re-confirmed zero violations - the Section 14 fix holds), and - the two hardest things to regression-test in this app - cross-tab real-time tick push and alert firing on the in-process bus, the exact two behaviors that took hand-run two-tab Playwright sessions to verify each time they were touched. One real, non-obvious finding while building this: the suite's first full run threw a genuine console error on every single route - a CSP violation, `'unsafe-eval' is not an allowed source of script` - which turned out to be `next dev`'s HMR/React Refresh legitimately needing `eval()`, colliding with the strict CSP added in the Section 14 pass (`script-src 'self' 'unsafe-inline'`, deliberately no `unsafe-eval`). Not a bug in either the CSP or the app - dev mode and production genuinely differ here - fixed by making `playwright.config.ts`'s `webServer` always run a production build (`npm run build && npm run start`), never `next dev`, matching how every other live-verification pass this session was actually done. Live-verified the fix itself: full 50-spec run failed against dev mode, passed cleanly against a production server, and passed again on immediate re-run against the already-warm server (no flakiness, no state leakage between specs).

**Phase 2 progress note (2026-09-23, Kalshi/Polymarket adapters):** the PRD's own MVP scope line (Section 2) says "Sportsbook decision support; prediction-market architecture prepared but gated," and Appendix C is even more explicit: "Kalshi/Polymarket adapters designed now; UI launched after legal/data review." That's exactly what got built - `lib/providers/kalshi/` and `lib/providers/polymarket/`, mirroring `lib/providers/the-odds-api/`'s own client+normalizer+fixture-test pattern, with zero UI, ingestion pipeline, or schema wiring (a deliberate stop, not an oversight - going further would mean building ahead of the PRD's own gate). Every endpoint path, response wrapper shape, and field name was verified directly against each provider's current published docs rather than trusted from training knowledge - the same discipline this project needed for Clerk/Stripe elsewhere, since an external API's shape can drift or simply be misremembered, and a wrong field name here fails silently at runtime. That verification caught two real, non-obvious things before they became bugs: Kalshi's order book returns *bids only* for both Yes and No sides (no separate "asks" array - a Yes bid at X is equivalent to a No ask at 1-X, per their own docs), and Polymarket's `outcomes`/`outcomePrices`/`clobTokenIds` fields are JSON-encoded *strings*, not arrays - confirmed with a literal example pulled from their own docs page, not assumed. Both providers' market-data reads are public/unauthenticated (confirmed, not assumed) - no API key needed; Kalshi's client defaults to their demo environment per the PRD's own "demo-first testing" instruction. 23 new unit tests (131 total passing), full typecheck/lint/build clean. See README.md's "Prediction-market adapters" section for the full writeup.

**Phase 1 progress note (2026-09-24, observability/error tracking):** with the engineering backlog for Phase 0/1/2-groundwork closed and legal review pending on the prediction-market outreach, this closed a genuine remaining gap rather than building ahead of that review: no error tracking or structured logging existed anywhere in this app - 5 files had raw, inconsistent `console.*` calls, and there was no global error boundary at all (an unhandled render error fell through to Next's default, unstyled screen with nothing recording it). Added `lib/observability/` (always-on structured logger, zero config; a Sentry error-capture seam gated on `SENTRY_DSN`, following the exact same pattern as `lib/data-source.ts`/`lib/auth/session.ts`), the full `@sentry/nextjs` v11 wiring (`instrumentation.ts`, `instrumentation-client.ts`, `sentry.{server,edge}.config.ts`, a conditional `withSentryConfig` wrap in `next.config.mjs`), and `app/global-error.tsx` (previously nonexistent). A real, non-obvious question got checked rather than assumed: this project already found that `instrumentation.ts` compiles into an isolated bundle that doesn't share module-scoped state with route handlers (the alert-evaluation gap) - does that break Sentry's own documented `instrumentation.ts` pattern too? Verified directly against the installed `@sentry/core` source: Sentry stores its client on `globalThis.__SENTRY__`, not module-scoped state, so it survives bundle isolation for a completely different reason than why the alert listener couldn't live there - two different mechanisms, neither finding generalizes to the other. Also verified `@sentry/nextjs`'s peer-dependency range and current API conventions directly (v11 uses `instrumentation-client.ts`, not the older `sentry.client.config.ts`, which now just warns) rather than assumed from training knowledge, matching the same discipline the Kalshi/Polymarket adapters needed. Live-verified: `npm run build` with zero env vars is unchanged (the sacred "zero config to run" invariant); a build with `SENTRY_DSN` set but no `SENTRY_AUTH_TOKEN` confirms the config wrap is correctly skipped (no source-map upload attempted without real credentials); a running production server with a fake-but-valid `SENTRY_DSN` took a deliberately bad Stripe webhook signature and correctly logged + called through to `Sentry.captureException` without throwing or changing the existing `400` response; the full 50-spec Playwright suite (including the WCAG scan) still passes unchanged. **Disclosed, not fixed**: actual delivery to a real Sentry project and the build-time source-map upload path are unverified - no Sentry account exists in this environment, same gap as Stripe/Clerk elsewhere. Also disclosed: the edge bundle grew from 78.7 kB to 126 kB even with Sentry unconfigured, since `instrumentation.ts` unconditionally imports `@sentry/nextjs` and Next compiles it for the edge runtime too - unlike the earlier `ioredis` incident, `@sentry/nextjs` ships real edge-compatible exports (confirmed via its own `package.json`), so this is a real but comfortably-within-limits size cost, not a broken build. 9 new unit tests (140 total passing).

**Phase 1 progress note (2026-09-24, email alert delivery):** closed a real, previously-undiscovered MVP-scope gap - Section 10.2 is explicit that "Channels: in-app and email at MVP; push/SMS later," but `AlertDef.channel` accepting `"email"` was 100% decorative: `lib/alerts/evaluate.ts` never branched on it, so selecting Email silently behaved identically to In-app, forever. No provider is named in the PRD for this (unlike Clerk/Stripe, which are named in Section 7.1's stack table) - confirmed with the founder before building, who chose Resend. `lib/notifications/email.ts` sends via Resend's SDK, gated on `RESEND_API_KEY` (same zero-config-by-default seam as every other integration), with content meeting Section 10.2's exact requirements (market identity, trigger evidence, timestamp, manage-alert link; no loss-chasing/urgency language) and HTML-escaping the alert's user-entered `subjectLabel` before interpolating it into the email body - unescaped, that would have been a real injection vector, not a hypothetical one. Verified Resend's current SDK API directly against their live docs rather than assumed (`{data, error}` return shape, not exceptions; `onboarding@resend.dev` as their documented sandbox From-address). Live-verified with a REAL network round trip, not just mocked: created a real email-channel alert via the API, triggered it with `RESEND_API_KEY` unset (clean no-op log line) and again with a fake-but-valid-shaped key (a genuine request reached Resend's live API, got back a real "API key is invalid" response, which was caught and logged without crashing the server either way). One real test-fragility bug found and fixed along the way, unrelated to the feature itself: `lib/alerts/evaluate.test.ts`'s existing tests locate a "real" alert via `listAlerts().find(a => a.conditionType === "edge_threshold")`, which silently resolves to the WRONG alert once another test in the same file creates a second edge_threshold-conditioned alert with a deliberately-invalid subjectId (it gets prepended and shadows the real one) - fixed by pulling a real outcome ID straight from the opportunity feed instead, in the new tests this pass added. 8 new unit tests (148 total passing).

**Phase 1 progress note (2026-09-24, audit logging):** closed another real, previously-undiscovered gap in the same sweep that found the email one - the PRD names "Audit" as its own dedicated admin module (Section 11.1: "Immutable admin actions, exports, sign-ins, overrides, and data corrections") and lists audit logging as a required security control (Section 12.2), and `AuditLog` has been a real Prisma model since this schema was first written, but nothing anywhere ever called `prisma.auditLog.create()` - documented-but-unwired, exactly the state `Bankroll` was in before it got built. `lib/audit/log.ts`'s `recordAuditLog()` now gets called from the two real Postgres write paths that actually exist - the Stripe webhook (plan changes) and the Clerk webhook (user create/update) - and the admin console has a new "Audit log" panel reading it back, real-mode only (mock mode shows a clear placeholder, same reasoning the MFA check already uses). `beforeHash`/`afterHash` (not raw state) was already the schema's own design, not a new choice - a SHA-256 digest proves what changed without duplicating sensitive data into a log table with potentially different retention rules. Took an explicit `PrismaClient` param (matching `lib/ingest/circuit-breaker.ts`'s convention) so the write shape/hashing logic is unit-testable against a fake Prisma - Docker's daemon was unresponsive again when this was built (the same intermittent issue noted on 2026-09-22, closed once it recovered that time), so the real `prisma.auditLog.create()` query itself isn't live-tested against an actual Postgres this pass, a disclosed gap, not a skipped one. 5 new unit tests; full e2e suite (50 specs) still passes, including a live curl check that the new admin panel renders its mock-mode placeholder correctly.

**Phase 2 progress note (2026-09-24, prediction markets browse/compare screen):** with legal review cleared (see the update above), built the first real UI on top of the read-only Kalshi/Polymarket adapters - a new `/predictions` screen comparing Kalshi vs. Polymarket prices for the same real-world question, the prediction-market analogue of comparing sportsbook odds across FanDuel/DraftKings. Deliberately scoped as mock-data-first (`lib/predictions/mock-data.ts`, a small hand-written seed set, not procedurally generated), the same bootstrapping path the sportsbook side itself took before its own real ingestion pipeline existed - building a full real ingestion pipeline for two more providers (identity resolution, circuit breaker, schema/migrations) in the same pass as the UI would have been a much bigger, separate lift, so it's explicitly deferred, not skipped. The interesting new logic is market matching (`lib/predictions/matching.ts`): normalized-token Jaccard similarity between each provider's own title text, greedy highest-confidence-first, one match per market per side, deliberately simple (no ML/embeddings, no stemming - documented as a known limitation, not an oversight) - matches the PRD's own framing for exactly this problem (Section 11.1's "Mapping review" admin module: "Unmatched/ambiguous teams, events, markets, books; merge/split with audit," the identical concept already used for sportsbook identity resolution). Anything unmatched surfaces honestly in its own section rather than being hidden or guessed at. Verified against a hand-traced edge case built into the fixture set on purpose: a closed Kalshi market whose title overlaps an open Polymarket market above the match threshold but for a different month - confirmed the greedy highest-similarity-first algorithm correctly prefers the true match and leaves the closed one honestly unmatched, not the naive first-match-wins bug that would have paired them wrongly. 11 new unit tests (164 total), full 52-spec e2e suite (added `/predictions` to the smoke and WCAG scans) still passes, and a live curl check confirmed the rendered HTML shows real computed prices/spreads, not placeholder content. **Explicitly deferred, stated plainly**: the "prediction portfolio" (Section 15.2 - a self-tracked record of positions, the Tracker equivalent for prediction markets) was not built this pass - the browse/compare screen was the higher-value, more novel piece to prove out first, and portfolio tracking would mostly reuse the existing Tracker's own CRUD/settle-controls pattern rather than needing new design.

**Phase 2 progress note (2026-09-25, prediction portfolio):** closed the other named piece of Section 15.2's "prediction portfolio" - a self-tracked record of Kalshi/Polymarket positions, the Tracker equivalent for prediction markets, deferred explicitly in the previous pass rather than built alongside the browse/compare screen. Mirrors the Tracker's own architecture closely: `PredictionPosition` (`lib/types.ts`), `lib/calc/prediction-settlement.ts` (the `settleBet()` equivalent - deliberately narrower, no cash-out states, since a binary Yes/No contract either resolves or doesn't, unlike a sportsbook bet that can be cashed out early), mock CRUD in `lib/mock/user-data.ts`, `app/api/v1/predictions/positions/{,[positionId]}` routes, and a new "Your positions" panel + manual-entry form on the same `/predictions` screen. Settlement math: a position bought at price P with stake S pays back `S/P` if correct (each dollar buys `1/P` contracts, each worth $1), `0` if wrong, `S` unchanged if voided. Live-verified end to end against a running production server, not just unit-tested: created a real $25 position at a 0.40 entry price via the API, settled it "won," and confirmed it returned exactly $62.50 (net +$37.50) - matching the unit tests' golden vector exactly, and confirmed the rendered HTML shows the same figures. 6 new settlement tests plus a new e2e spec (add position → settle → verify), full 54-spec suite passing.

**Phase 2 progress note (2026-09-26, real prediction-market ingestion):** closed the last remaining gap in the Kalshi/Polymarket roadmap - a real ingestion pipeline, mirroring `lib/ingest/pipeline.ts`'s own shape for The Odds API. `lib/ingest/prediction-pipeline.ts` fetches via the existing adapters and upserts into three new tables (`PredictionMarket`, `PredictionOutcome`, `PredictionMarketMatch`), reusing the *already provider-agnostic* `IngestionRun`/`ProviderHealth`/circuit-breaker infrastructure unchanged - just two new seeded `Provider` rows. No identity-resolution step, unlike the sportsbook pipeline: a Kalshi/Polymarket market has no canonical Team/Event to resolve against, it IS the canonical unit. `lib/ingest/prediction-matching-persist.ts` runs the exact same, unmodified `lib/predictions/matching.ts` logic against real stored rows once per pass (after both providers ingest), persisting matches and recording unmatched markets as real `MappingException` rows (`entityType: "prediction_market"`) - the identical admin-review-queue concept Section 11.1 already uses for sportsbook identity, reusing its exact dedup behavior. `lib/db/predictions-queries.ts` is the real-mode read path, wired into `lib/data-source.ts` so `/predictions` never branches on `USE_MOCK_DATA` itself - and, matching `lib/db/queries.ts`'s own established precedent for `ConsensusSnapshot`, recomputes matching fresh at read time rather than reading `PredictionMarketMatch` back (always at least as current; the table is a lineage/audit trail, not a cache). Docker's daemon was unresponsive again when this was built and didn't recover this pass (unlike the admin-RBAC pass, where it did) - `prisma/migrations/20260925124215_add_prediction_markets/` is hand-written matching Prisma's own conventions, same precedent as `add_user_role`, but **unlike that one, not yet retroactively confirmed against a real `prisma migrate deploy` run** - flagged plainly in DEPLOYMENT.md as still open, not glossed over. **Update (2026-11-04): retroactively confirmed.** Docker was responsive again; `prisma migrate status` reports the schema up to date with zero drift, the three tables match `schema.prisma` field-for-field (including `Decimal(6,4)`/`Decimal(5,4)` precision), a real Prisma round-trip confirmed the unique constraint and FK constraints are actually enforced at the database level (not just present in `\d` output), and a full real run of `npm run ingest:predictions` against both live provider APIs wrote 300 real markets + 1,002 real outcomes through the actual pipeline, with matching/`MappingException` persistence also exercised for real. The hand-written SQL was correct; nothing to fix. 11 new unit tests against a fake Prisma, deliberately mocking only the network boundary (`fetchMarkets`) so real normalize/upsert/matching logic runs for real in the test. Live-verified what's possible without a real database: `USE_MOCK_DATA=false` against an unreachable Postgres fails `/predictions` as a clean `500` without crashing the process, and `/api/health` correctly reports the outage. Full 54-spec e2e suite (mock mode, unaffected by the new real-mode branch) still passes. One unrelated environment issue found and fixed along the way: dozens of orphaned Playwright/Node processes had accumulated across the session (some days old), causing a spurious e2e worker crash from resource exhaustion, not a code defect - cleaned up before re-verifying.

**Phase 1 progress note (2026-09-27, real Odds API key + a genuine CLI bug found and fixed):** the founder provided a real `ODDS_PROVIDER_API_KEY` in their local `.env` and asked to run the ingest command - verifying it surfaced a real, previously-undiscovered gap rather than a hypothetical one. `next dev`/`build`/`start` auto-load `.env` (Next's own built-in support), but `scripts/ingest.ts`, `scripts/ingest-predictions.ts`, and `prisma/seed.ts` all run via a bare `tsx` process, which does not - confirmed empirically (a real run against the actual key returned a 401 through the app's own client before the fix, then succeeded once diagnosed as a shell-quoting artifact in the *test*, not the app; the deeper issue was that `npm run ingest` itself would never have seen the key at all without manually exporting it first, since tsx never read `.env` in the first place). Fixed by adding `import "dotenv/config"` as the literal first import in all three scripts (before anything that reads `process.env` at module-load time, like `sentry.server.config.ts` or `new PrismaClient()`), and installing `dotenv` as an explicit devDependency rather than relying on it being present transitively. Live-verified end to end with the founder's real key and zero manual env exports: `npm run ingest -- --league nfl` correctly picked up the key from `.env`, got past every config check, and failed only at the expected, already-known point - no real Postgres running at `localhost:5432` (Docker still unresponsive) - proving both that the key itself is valid (confirmed separately via a direct call returning a real 76-sport list, 500/500 quota remaining) and that the fix works, not just that it compiles. Full test suite (181 passing) and a clean production build confirmed unaffected.

**Phase 1 progress note (2026-09-27, real prediction-market ingestion + two more real bugs):** built and live-verified the real Kalshi/Polymarket ingestion pipeline end to end against a real local Postgres (Docker) and both real APIs - see README's "Real prediction-market ingestion" section. Found and fixed two genuine, previously-undiscovered bugs along the way: (1) `lib/ingest/identity.ts` was writing `Outcome.participantId` as a `Team.id` instead of the `EventParticipant.id` the real foreign key actually requires, only caught by running real fetched odds through a real Postgres for the first time - the fake-Prisma unit tests never enforced foreign keys at all, so this had been latent since the identity-resolution code was first written; fixed the write path and added real FK validation plus regression tests to `identity.test.ts` so this class of bug can't hide again. (2) Kalshi's `GetMarkets` endpoint rejected `status: "active"` with a real 400 - `"active"` is a Market-object status value, not a member of the separate, coarser query-filter enum (`unopened|open|paused|closed|settled`), a distinction the file's own header comment had already warned about without ever actually being enforced by a distinct type; added `KalshiMarketStatusFilter` and fixed the call site to pass `"open"`.

**Phase 1 progress note (2026-09-27, test-suite isolation bug found while "stabilizing flaky alert tests"):** asked to fix apparent flakiness in `lib/alerts/evaluate.test.ts` (3 tests intermittently failing), initially assumed - wrongly - to be the same wall-clock/quiet-hours class of bug `daytimeNow()` already fixed once before. It wasn't: the real cause is that `@prisma/client` bundles `dotenv` and auto-loads `.env` as a side effect the instant anything imports it (confirmed directly against `node_modules/@prisma/client`'s runtime, not assumed) - and `lib/data-source.ts` imports `lib/db/prisma.ts` at module scope, so any test reaching it (even indirectly, like `evaluate.ts`) silently inherits whatever `USE_MOCK_DATA` happens to be sitting in the developer's *local* `.env`. That had been `"false"` all session for the real-ingestion verification work above, which flipped `evaluateAlerts()`'s outcome lookups into querying a real Postgres that has none of the mock store's seeded IDs - failures depended on which test file in a given vitest worker happened to import Prisma first (`process.env` is shared per-worker-process), not on any bug in the code under test, which is exactly why it looked randomly flaky rather than consistently broken. Fixed at the test-runner layer, not the app: a new `vitest.setup.ts` force-sets `process.env.USE_MOCK_DATA = "true"` before any test file's own imports run; confirmed against the actual installed `dotenv` package that it doesn't override already-set variables by default, so this wins regardless of import order or `.env`'s contents. Verified by repeating the full suite and the isolated file multiple times back to back (previously inconsistent, now 183/183 passing every time).

**Phase 1 progress note (2026-09-28, bankroll wired to real Postgres):** founder confirmed plain columns are fine for bankroll data (item 6, resolved above), so wired it up - the first piece of per-user activity data to reach real storage, unlike tracker/alerts/watchlist, which stay mock-only for the reason `lib/alerts/evaluate.ts`'s header already documents (real mode there needs a real Postgres `User` row behind `session.userId`, which only exists once Clerk's webhook has synced one). Found and fixed two real, previously-latent schema gaps while doing this: (1) `Bankroll.userId` had no `@unique` constraint, so nothing actually enforced "one bankroll per user" at the database level the way `lib/mock/user-data.ts`'s `Map<userId, settings>` does implicitly - a real bug waiting to happen the first time `upsert` was used against it; (2) the model had no `updatedAt` column at all despite `BankrollSettings`'s own type contract requiring one. Added both via a real migration (`20260928000000_bankroll_unique_user_and_updated_at`), applied against the local Postgres - `prisma migrate dev` refused to run non-interactively in this environment, so used `prisma migrate diff` to get Prisma's own generated SQL (not hand-guessed), then had to `prisma migrate resolve --applied` the four prior migrations first, since this database's `_prisma_migrations` history table didn't exist. **Correction, found the next day (see the 2026-09-28 automatic-settlement note below): the real cause wasn't a pre-existing gap in this environment - it was `prisma migrate diff --shadow-database-url` pointing at this exact same database, which Prisma resets as part of a diff run. This note's "baselining" fixed the symptom, not the cause, and the same mistake wiped the database again the very next migration.** Also corrected `User.bankrolls Bankroll[]` to `User.bankroll Bankroll?`, since the new unique constraint makes it genuinely one-to-one, not a Prisma-level typing gap the DB migration itself needed. `lib/db/queries.ts` now has real `getBankroll`/`setBankroll`/`clearBankroll` (Decimal-to-number conversion, the same max-stake-fraction cap the mock side already applies, `deleteMany` instead of `delete` so clearing a never-set bankroll is a no-op rather than a thrown P2025), wired through `lib/data-source.ts`'s existing `USE_MOCK_DATA` seam and called from `app/api/v1/account/bankroll/route.ts`. Live-verified against the real database, not just typechecked: created a real throwaway `User` row, ran get/set/upsert/clear through the actual `lib/db/queries.ts` functions, confirmed the over-cap value got clamped server-side, confirmed a second `setBankroll` call updated the same row rather than inserting a duplicate (`prisma.bankroll.count()` stayed at 1), and confirmed `clearBankroll` returns `true` then `false` on a second call - then deleted the temp user. Full test suite (183 passing), typecheck, and lint all clean.

**Phase 1 progress note (2026-09-28, automatic settlement built for real + a real data-loss incident):** asked to complete item 7 - checked the actual code first rather than trusting this file's own description, and found "requires explicit confirmation unless result-mapping confidence is high" described a feature that had never been built at all: `settleTrackedBet()` was 100% manual, no schema anywhere stored a real game result, and no confidence logic existed. Built it for real rather than just picking a number: `Event.homeScore`/`awayScore` (migration `20260928010000_event_scores`), `fetchScores()` in `lib/providers/the-odds-api/client.ts` (live-verified against the real API), `lib/ingest/results-pipeline.ts`'s `ingestResultsForLeague()` (`npm run ingest:results`, reusing the odds pipeline's own `SourceEntity` mapping rather than re-solving identity), and `lib/tracker/settlement.ts`'s confidence-tiered matching (exact `Event.id` = 1.0, fuzzy `"Away @ Home"` + team-name + date match for CSV imports = 0.85) with `AUTO_SETTLE_CONFIDENCE_THRESHOLD = 0.9` as the proposed default - placing fuzzy CSV-import matches deliberately below the auto-confirm line. Spread/total bets are never auto-settled at any confidence: `TrackedBet` never stored the line a bet was placed at, so won/lost/push can't be determined at all without guessing - a real, disclosed data gap, not a threshold problem. Wired into the Tracker page (`components/tracker/auto-settle-panel.tsx`, `POST /api/v1/tracker/auto-settle`), evaluated on page load rather than the same realtime-tick bus alerts use (a scoped-down, disclosed choice). 10 new unit tests for the matching logic in isolation.

**Real mistake made and fixed during this same pass:** generating the migration diffs for both this and the prior bankroll migration used `prisma migrate diff --shadow-database-url` pointed at the *same* local Postgres as the real `DATABASE_URL`, instead of a separate throwaway database. Prisma resets whatever it's given as the shadow database as part of a diff run - pointing it at the real "edgehub" database wiped every table's data (schema and migrations survived; all rows didn't) twice, which is also the true explanation for the "`_prisma_migrations` doesn't exist" symptom the bankroll note above attributed to a pre-existing environment gap. Caught when `npm run ingest` failed with "provider not seeded" immediately after what should have been a working database. Nothing lost was irrecoverable (all re-derivable from `npm run db:seed` + real ingestion, not user-entered data) - recovered by reseeding and re-running odds + prediction-market ingestion for real, then verified the actual settlement feature end to end: wrote a real final score to a real `Event` row, created a real tracked bet backing the real winner, and confirmed `runAutoSettlement()` correctly auto-confirmed it at confidence 1.0 with the right P/L. **Lesson for next time: never pass a real `DATABASE_URL` as `--shadow-database-url` - omit the flag (Prisma manages its own disposable shadow database on the same connection by default) or point it at a genuinely separate database.**

**Phase 1 progress note (2026-12-05, full team rosters):** the canonical team catalog (`lib/mock/catalog.ts`, seeded by `prisma/seed.ts`) held only a 6-8 team "representative subset" per league, so real-mode identity resolution could resolve almost nothing: a live `npm run ingest` for NFL/NBA/NHL fetched 46 real games and resolved 2. Expanded to full rosters - 124 teams (NFL 32, NBA 30, MLB 30, NHL 32) - generated from ESPN's `/teams` endpoint and cross-checked live against The Odds API's `/participants` list for all four leagues. The two providers agree on every real team's name except three, which are now `aliases` in the catalog and seeded as `ProviderMapping` rows (the cache `resolveTeam()` already checks first): "LA Clippers" / "Los Angeles Clippers", "Montréal Canadiens" / "Montreal Canadiens", "St Louis Blues" / "St. Louis Blues". Also fixed four existing names that had never matched either provider: "Minneapolis Timberwolves", "Denver Avalanche", "Sunrise Panthers", "Las Vegas Golden Knights" -> Minnesota / Colorado / Florida / Vegas. Existing team keys kept (e.g. `NYK`) so seeded rows update in place instead of duplicating. `resolveTeam()` made null-safe for teams with no city (the Athletics).

Mock mode is unchanged on purpose: `lib/mock/store.ts` builds its slate from `MOCK_SLATE_TEAM_KEYS`, the original subset in its original order, so the seeded RNG produces identical mock data and every existing test passes untouched. 4 new catalog tests. **Verified live** against the real compose Postgres: re-seed is idempotent (32/30/30/32 teams, 6 alias rows), and the same `npm run ingest -- --league nfl,nba,nhl` now resolves **46 of 46** real games (was 2 of 46). This was a prerequisite for `USE_MOCK_DATA=false` regardless of any other provider.

**Phase 2 progress note (2026-12-05, ESPN live game state - from the founder's `sports_ingest.py`):** the founder supplied a Python prototype that polled ESPN's public scoreboard for NFL/NBA/MLB and wrote JSON files. Ported it to TypeScript instead of running it alongside the app: `lib/providers/espn/` (client/normalize/types, same shape as the Kalshi/Polymarket adapters), `lib/ingest/live-games-pipeline.ts`, `npm run ingest:live` (`--watch` keeps the prototype's adaptive 60s-live / 5-min-idle cadence and 429 Retry-After handling; repeated failures go through the shared circuit breaker), and a new `LiveGameState` table (migration `add_live_game_states`, generated by `prisma migrate dev` against the real compose Postgres, not hand-written). NHL added, since the catalog covers it. ESPN games are matched onto Events the odds pipeline already created (same league + home/away teams, start within 12h, doubleheader tiebreak within 90 min); it never creates Events and never writes `Event.status/homeScore/awayScore` - the licensed Odds API stays the settlement source of truth. When ESPN reports a final that disagrees with the Odds API's result already on Event, `LiveGameState.resultDiscrepancy` is set and a `live_ingest_result_discrepancy` warning is logged. **Internal only - see item 9.**

Real-data findings (ESPN responses inspected live for all four leagues before writing any types): scores arrive as strings; NBA/NHL stat leaders are per-team, not per-game, so the prototype silently collected none for those leagues; ESPN reports pre-game scores as `"0"`, stored here as null rather than a fake 0-0; and **ESPN's default scoreboard keeps serving the previous day's slate for hours after midnight Eastern** - at ~01:00 ET the default NHL view had none of that night's 12 games. The pipeline now also fetches an explicit today's-Eastern-date view and dedupes by event ID. The prototype has the same blind spot.

**Verified live:** 20 new unit tests (only `fetchScoreboard` mocked; fixtures are trimmed real ESPN responses), 217/217 total with the catalog tests, `tsc` clean. Against the real compose Postgres with real APIs: `npm run ingest` (dev Odds API key) created tonight's real Avalanche @ Rangers event (resolvable only after the Avalanche name fix in the full-rosters note above); `npm run ingest:live` matched ESPN's copy of that game onto it despite a 10-minute start-time difference between the providers, stored venue/status/6 stat leaders, and a repeat run created no duplicates (1 row, 1 SourceEntity, exceptions deduped). `prisma migrate status`: up to date. Not verified live: the results-discrepancy path (no game was final on both providers during this session - covered by unit tests) and `--watch` over a full game.

Re-run after the full-roster catalog expansion (note above): ESPN matched 27 real games (NFL 13, NBA 2, NHL 12). Every unmatched game was checked: all were either already final (no longer listed by The Odds API, which only returns upcoming games) or MLB spring-training games in February with no odds yet - none were matching misses.

| # | Decision | Status | Current finding / recommendation | Owner |
|---|---|---|---|---|
| 1 | Final product name/domain | **Open** | See "Name & domain" below. No blocking collision found in a preliminary search, but formal USPTO clearance is still required. | Founder + trademark counsel |
| 2 | Odds data provider | **Cleared** (2026-11-04) | Founder confirmed The Odds API's license covers displaying their odds data to our own end users. The Odds API is the provider - Professional tier ($29/mo) covers all 4 target books + all 3 target market types per the 2026-09-20 comparison below; see "Odds provider" below for upgrade-to-Business notes (historical archive, needed for the Elite plan's full retained history). | Founder |
| 3 | Gaming-law counsel engagement | **Cleared** (2026-09-24) | Counsel review complete - cleared to proceed, covering both the core sportsbook product and the Kalshi/Polymarket prediction-market roadmap, no jurisdiction restrictions or required copy/disclosure changes. See "3-4. Counsel and jurisdiction" below. | Founder |
| 4 | Launch jurisdiction(s) | **Cleared** (2026-09-24) | No jurisdiction exclusions required per counsel's review - not gated on state-by-state restriction. | Founder + counsel |
| 5 | Free/Pro/Elite pricing | **Cleared** (2026-09-27) | Founder confirmed the PRD's own default ($0 / $24.99 / $59.99) as final - no code change needed, `lib/billing/entitlements.ts` already implements it. | Founder |
| 6 | Bankroll input policy | **Cleared** (2026-09-28) | Founder confirmed plain columns are fine (not `notesEncrypted`-style encrypted-at-rest) - now wired to real Postgres, see the 2026-09-28 progress note below. | Founder |
| 7 | Automatic settlement confidence threshold | **Cleared** (2026-09-30) | Founder confirmed `AUTO_SETTLE_CONFIDENCE_THRESHOLD = 0.9` as final - exact-ID matches (1.0) auto-confirm, fuzzy CSV-import matches (0.85) always require a manual click, no code change needed. | Founder |
| 8 | AI launch scope/timing | **Cleared** (2026-11-04) | Founder confirmed: all three tiers (not Pro/Elite-only, a deliberate deviation from the PRD's stated default), full launch now (no staged beta). Matches what's already built - no code change needed, just set `OPENAI_API_KEY` in production. See "AI launch scope/timing" below. | Founder |
| 9 | ESPN live-score data rights | **Founder decision: display** (2026-12-05) - rights not confirmed | Founder chose to show ESPN live scores to users. ESPN's scoreboard endpoint is unofficial and unlicensed; this is a business-risk decision, not a counsel clearance. Mitigations built in: source attribution on every score, `SHOW_LIVE_SCORES=false` kill switch (hides all ESPN data with no deploy), and a tagged revert path (`REVERT_LOG.md`). Swap path: a licensed feed (Sportradar, SportsDataIO) behind the same adapter. See "9. ESPN live scores" below. | Founder |

---

## 1. Name & domain

**Preliminary web research (2026-09-20), not a substitute for formal clearance:**

- No sports-betting or gaming-industry trademark for "EdgeHub" turned up in general search.
- There **is** an established, actively-maintained product also named "EdgeHub": [Advantech's EdgeHub](https://www.advantech.com/en-us/products/edgehub/sub_a3e4d4db-6fb1-4809-b621-56f6968ca6bd), an industrial IoT edge-device-management platform (recent releases as of August 2026). Different market/goods class (industrial IoT vs. consumer sports-betting SaaS), so trademark *confusion* risk is likely low, but:
  - It dominates general search results for "EdgeHub," which is a real SEO/branding cost regardless of trademark risk.
  - Advantech is a large, established company - worth knowing they exist before getting attached to the name.
- Adjacent naming crowding in the sports-betting space: "EdgeSports" (Edge Sports LLC, an existing betting app) and "The Edge Systems Technologies LLC" (holds several unrelated "___ Genius" sports marks). Neither is a direct collision, but it confirms "Edge"-prefixed names are common in this category.

**Still required before committing to the name:**
1. A real USPTO search at [tmsearch.uspto.gov](https://tmsearch.uspto.gov/) (or through counsel) - general web search does not reliably surface exact-match trademark registrations.
2. Domain availability check for `edgehub.com` / `.io` / `.app` / `getedgehub.com` at an actual registrar (Namecheap/GoDaddy/etc.) - general search couldn't confirm live availability either way.
3. A decision on whether the Advantech collision (search-visibility, not legal) is acceptable or worth avoiding via a name variant.

**Recommendation:** don't block engineering on this - the codebase already treats "EdgeHub" as a working name per the PRD's own framing. Resolve it in parallel with Phase 0 items 3-4 (counsel engagement) since a trademark attorney doing formal clearance can check the name at the same time.

## 2. Odds data provider

Comparison researched 2026-09-20 against the PRD's exact MVP scope: NFL/NBA/MLB/NHL, moneyline/spread/total, FanDuel/DraftKings/BetMGM/Caesars.

| Provider | Pricing | Fit for MVP scope | Notes |
|---|---|---|---|
| **The Odds API** | Free ($0, 25 req/day, NBA/MLB h2h only) · **Professional ($29/mo, 20k req/mo)** · Business ($99/mo, 200k req/mo) | **Professional tier already covers all 4 target books + all 3 target market types.** Business tier adds Pinnacle/player props/50+ int'l books and a historical archive at no extra request cost. | This is the exact provider the PRD's own Appendix C cites as a technical reference. Self-serve, transparent pricing, no sales call required to start. **Gap found:** their public FAQ does not address display/redistribution rights - only their actual Terms of Service (or a direct question to them) can confirm the product can show their odds to end users, which is exactly the licensing question PRD Section 12.2 flags as a launch blocker. Confirm this before committing. |
| OpticOdds | Not public; community reports suggest ~$5k/mo per sport, enterprise sales process, no free tier | Likely overkill for MVP | Premium/enterprise-first provider - reasonable candidate for a later phase if The Odds API's coverage or rights turn out to be insufficient. |
| SportsDataIO | Not public; sales-quote only | Unclear - bundles odds+stats+fantasy | Reasonable option if you also want stats/fantasy data from one vendor, but bigger integration lift than needed for MVP. |
| Sportradar | $10k+/mo, enterprise contracts | Overkill for MVP | Official league-level data rights and gold-standard reliability, but priced far beyond what a 4-book/4-league MVP needs. |
| Genius Sports | Pricing gated behind sales | Overkill for MVP | Same tier as Sportradar - official rights, premium pricing. |

**Recommendation:** start a conversation with The Odds API about their Professional tier ($29/mo), and get explicit written confirmation of display/redistribution rights for a commercial product before signing anything. If they can't confirm that in writing, OpticOdds or SportsDataIO become the fallback despite the higher cost/onboarding lift.

**Note for later:** the Elite plan's "full retained history" line-history entitlement (Section 3.3) needs the Business tier's historical archive, not Professional - worth budgeting for that upgrade once past MVP validation.

**Update (2026-11-04): Cleared.** Founder confirmed The Odds API's license covers displaying their odds data to our own end users - the exact gap flagged above. This was the one open item blocking Phase 1's real ingestion pipeline from going live (see the 2026-09-20 progress note at the top of this file: the full odds-swap code path - `lib/providers/the-odds-api/`, `lib/ingest/`, `lib/db/queries.ts`, `lib/data-source.ts`'s `USE_MOCK_DATA` switch - was already built and waiting on exactly this confirmation). Subscribing to a paid tier (Professional, $29/mo, per the comparison above) and setting `ODDS_PROVIDER_API_KEY` + `USE_MOCK_DATA=false` in production is now unblocked. The founder's existing personal/dev API key (used for the 2026-09-27 live ingestion verification) is on a free tier and should not be assumed sufficient for production traffic - confirm the paid subscription is actually in place before flipping `USE_MOCK_DATA=false` on the deployed app.

## 3-4. Counsel and jurisdiction

RFP drafted: see [`COUNSEL_RFP.md`](./COUNSEL_RFP.md) - ready to customize and send to prospective firms. Covers product/regulatory classification, state-availability analysis, marketing-claims review, affiliate compliance, policy-document review, data-licensing review, responsible-gambling requirements, and a separately-scoped question on the Kalshi/Polymarket prediction-market roadmap (flagged as possibly needing different counsel, since it's a CFTC/derivatives question rather than a state-gambling-law one).

Candidate firms researched: see [`COUNSEL_CANDIDATES.md`](./COUNSEL_CANDIDATES.md) - tiered shortlist (affiliate/software-provider fit vs. large gaming-law generalists vs. CFTC/prediction-market specialists).

Cover emails drafted:
- [`COVER_EMAIL_TIER1.md`](./COVER_EMAIL_TIER1.md) - base template + a firm-specific paragraph per Tier 1 candidate (affiliate/software-provider fit).
- [`COVER_EMAIL_TIER2.md`](./COVER_EMAIL_TIER2.md) - same base ask, reframed around regulatory depth (state-reg drafting, compliance-committee experience) since these firms' fit is operator-side rather than affiliate-side; adds an upfront fixed-fee ask given likely higher pricing.
- [`COVER_EMAIL_PREDICTION_MARKETS.md`](./COVER_EMAIL_PREDICTION_MARKETS.md) - narrower, exploratory-only email (no RFP attached) for the CFTC/prediction-market specialists, since that's a gated Phase 2 item, not a launch blocker. Includes a separate dual-scope variant for Sidley Austin, the one firm that could plausibly handle both the core-product work and this question.

**Update (2026-09-23): both the Tier 1 gaming-law RFP emails and the prediction-market outreach emails have been sent** (confirmed by the founder - sent by them directly, since this environment has no email-sending capability). Tier 2 was not part of this round - per the original recommended sequencing, only escalate to Tier 2 if none of the Tier 1 firms pan out on fit/price/availability.

**Update (2026-09-24): counsel review is back - cleared to proceed** (confirmed by the founder). Covers both the core sportsbook product and the Kalshi/Polymarket prediction-market roadmap - the "possibly needing different counsel" concern flagged above didn't end up requiring a separate engagement. No jurisdiction exclusions and no required copy/disclosure changes. Items 3 and 4 above are now marked Cleared rather than Open. This is also what unblocks the Phase 2 gate ("Kalshi/Polymarket adapters designed now; UI launched after legal/data review" - Appendix C) - see README.md's "Prediction-market adapters" section, which should be updated once that work actually starts.

Still open: no further counsel action needed at this time - engagement details (which firm, fee structure) weren't specified when this update was logged; add them here if/when relevant.

## 5-8. Pricing, bankroll, settlement, AI launch

Pricing (item 5), bankroll policy (item 6), and the settlement confidence threshold (item 7) are now all **Cleared** - the founder confirmed each PRD-stated default as final, no code changes needed since the code already implemented them (`lib/billing/entitlements.ts` for pricing; `app/(app)/account`'s bankroll panel + `lib/calc/kelly.ts` for bankroll/sizing; `lib/tracker/settlement.ts` for settlement).

**Item 8, AI launch scope/timing - Cleared (2026-11-04).** Before asking, a real discrepancy was checked and surfaced: the PRD's own default framing (as recorded in this log) says "Pro/Elite feature, limited beta first," but `lib/billing/entitlements.ts` already gives **Free tier** 3 AI explanations/day too (Pro: 30/day, Elite: unlimited/fair-use) - not Pro/Elite-exclusive - and no "limited beta" gating mechanism exists; the only real on/off switch is whether `OPENAI_API_KEY` is set (unset = everyone gets the deterministic evidence-grounded fallback template in `lib/ai/explain.ts`, PRD Section 9; set = real OpenAI calls, schema-validated, falling back to the template on any validation failure). The dormant `FeatureFlag` Prisma model would be the natural place to build real beta-cohort gating, but nothing wires it up today.

Founder's decision, given that: **scope is all three tiers as already built** (a deliberate departure from the PRD's stated Pro/Elite-only default, not an oversight), and **timing is full launch now**, not a staged beta. This exactly matches the already-built, already-tested code - `app/(public)/pricing`'s copy already advertises the correct per-tier AI quotas, and `app/api/v1/outcomes/[outcomeId]/explain/route.ts` already enforces them via `hasQuotaRemaining()`. No code change needed. The only remaining action is operational: set a real `OPENAI_API_KEY` in production.

## 9. ESPN live scores

**Founder decision (2026-12-05): show ESPN live scores to users.** `lib/providers/espn/` reads `site.api.espn.com`'s scoreboard - unofficial, undocumented, no SLA, and no commercial license (the founder's own prototype header said "Use only with source permission"). Counsel's 2026-09-24 review covered the product and the prediction-market roadmap, not this data source; the founder made this call knowing that, so this item records a decision, not a clearance.

What users see: an in-progress / final score line on Markets, Opportunities and Dashboard rows, and a game card (score, period/clock, venue, stat leaders) on the Analyzer detail page, each labelled "Live scores: ESPN" with an "updated X ago" time. An in-progress game whose data is more than 5 minutes old is shown as "Live (delayed)", never as current. Real ESPN venue names replace the old `"<city> Arena"` placeholder. Pre-game ESPN data is not shown.

If ESPN objects, or a licensed feed is adopted: set `SHOW_LIVE_SCORES=false` (immediate, no deploy - removes scores, attribution and ESPN venue names from every page and API response), then follow `REVERT_LOG.md` to remove the integration from the code if wanted. Options to properly clear this item later: counsel review of ESPN use, or a licensed live-scores feed behind the same adapter shape.

## Engineering decision: market line identity (audit M03.01, 2026-12-05)

Approved by the founder as Stage 1 of the "Trustworthy Numbers, Durable Data" sprint. This is an architecture decision, not a founder/business item, so it is not in the table above.

**Problem (audit finding).** Every spread and total line for an event shared one market (`lineKey = "current"` in `lib/ingest/identity.ts`). `buildMarketView` in `lib/db/queries.ts` then de-vigged, averaged and picked a "best price" across books quoting *different* lines, for example FanDuel's Celtics -3.5 against DraftKings' Celtics -4.5. That produced false best prices, edges and EVs. Measured in the live database on 2026-12-05 before the fix: 42/118 spread and 60/118 total outcomes mixed lines in their current quotes (62 and 76 across full history).

**Decision.**
1. **A spread or total market is exactly one line.** The identity rules live in one shared module, `lib/markets/lines.ts`, used by ingestion, the real read path, the mock store and the migration:
   - Spreads are keyed by the home team's line: `home:-3.5`. The away quote at +3.5 lands in the same market, so both sides of a line are always together.
   - Totals are keyed by the number: `total:220.5`.
   - Moneyline keeps `current`, unchanged, so existing moneyline markets needed no migration.
   - Lines are rounded to 2 decimals, matching `odds_snapshots.point`, and -0 is normalised to 0.
   - Alternate lines automatically become separate markets.
2. **One shared calculation for both data modes.** `lib/markets/outcome-views.ts` replaces the copies that used to exist in `lib/mock/store.ts` and `lib/db/queries.ts`. Within a market:
   - A quote whose point isn't the market's line is dropped.
   - A book counts toward consensus only if it quotes *every* required side, all fresh.
   - A market missing an opposing side gets no consensus, so it has no edge and no EV, is never "complete", and is never ranked.
3. **Superseded lines.** When a book moves from -3.5 to -4, its last -3.5 quote remains in `current_odds` but is no longer offered. `activeQuoteKeys` keeps only each book's most recent fetch per event and market type. A line no book currently offers is hidden from listings and rankings. It still resolves by ID, so old analyzer links show "unavailable" rather than a 404.
4. **Quotes that can't be placed are refused, never guessed.** For example, a spread with no point: ingestion skips it and records a warning in the run.
5. **History is preserved.** `npm run db:migrate-lines` (`lib/markets/line-migration.ts`) regrouped the 9,252 existing spread/total snapshots into 276 line markets. No snapshot was deleted or altered except its `marketId`/`outcomeId`; a content fingerprint of all 13,878 snapshots was identical before and after. The 118 old mixed-line markets are kept, because 4,670 opportunity and 2,335 consensus snapshot rows of history point at them. They were renamed `legacy-mixed-lines` and set to `suspended`. The full move list is in the audit file next to the backups. Rollback is in `REVERT_LOG.md`.

**Visible effects.**
- Spread and total outcomes are labelled with their line, for example "Boston Celtics -3.5" (previously "Boston Celtics (spread)").
- When books disagree on the number, a game can list more than one spread or total line. A line only one book offers is shown but not ranked.
- Mock mode is unchanged: identical outcomes, prices, edges, scores and rankings, verified by hashing every mock market before and after.

**Known limits.**
- The Odds API's standard markets give one line per book, so alternate lines aren't ingested yet; the identity model supports them.
- Settlement of tracked spread/total bets still needs the bet's own line, which the tracker doesn't store (`lib/tracker/settlement.ts`). That is unchanged and is part of backlog item #2.

## Engineering decision: Odds API timeout, retry and rate-limit handling (sprint stage 4, 2026-12-06)

Approved by the founder as stage 4 of the "Trustworthy Numbers, Durable Data" sprint. Audit finding #6: the client called a bare `fetch()` with no timeout or retry, so one hung connection stalled a whole ingestion run, and a single transient 502 or 429 counted as a full failure toward the circuit breaker.

**Decision.** Every Odds API request goes through `lib/providers/the-odds-api/http.ts` `requestJson()`:
1. **Timeout:** 20 seconds per attempt, covering the response body.
2. **Retried:** timeouts, network errors, HTTP 5xx and HTTP 429. That's 3 attempts in all, with exponential backoff and up to 250 ms of jitter:
   - 1 s then 2 s for 5xx, timeouts and network errors;
   - 2 s then 4 s for a 429, per the provider's advice to retry "after a couple of seconds";
   - a `Retry-After` header is honoured if sent. If it asks for more than 30 seconds, the request fails at once rather than blocking the run.
3. **Never retried:** every other 4xx, plus the provider codes `OUT_OF_USAGE_CREDITS`, `INVALID_KEY`, `MISSING_KEY` and `DEACTIVATED_KEY` whatever the status. A retry can't fix these and could cost credits. The error body format `{message, error_code, details_url}` and the 401 for a bad key were confirmed against the live API on 2026-12-06.
4. **Errors:** always an `OddsApiError` carrying status (0 when no response), kind, provider error code, Retry-After, attempt count and the last known quota. The API key travels in the query string, so URLs are never put into errors or logs, and any network-layer message is redacted.
5. **Logging:** each retry logs one `odds_api_retry` warning, with no URL.
6. **Circuit breaker unchanged:** a run that succeeds after a retry counts as one success, and one that exhausts its retries counts as one failure.

**Credit cost.** The provider charges per successful odds or scores call (`x-requests-last`; 3 credits for an odds call with 3 markets). It doesn't document whether a timed-out request is charged, so in the worst case a league's odds call costs up to 3 times its normal price. Errors a retry can't fix are never retried.

**Not changed here:** scheduling (still manual), and opening the circuit breaker immediately on `OUT_OF_USAGE_CREDITS`. The breaker currently opens after 3 failed runs.

## Engineering decision: deployment safety quick wins (sprint stage 5, 2026-12-06)

Approved by the founder as stage 5 of the "Trustworthy Numbers, Durable Data" sprint. Scope is audit backlog #5, covering security findings §7 #4, #5, #11 and #13. Nothing is deployed. These changes make a future dev deployment safe by default.

1. **Demo-admin is off unless explicitly enabled (§7 #4).** In mock auth mode every visitor shares the demo account, which used to always be admin. On any reachable site that would hand `/admin` (provider health, audit log, shared demo data) to anyone.
   - The demo account is now admin only when `DEMO_ADMIN_ENABLED="true"` (`lib/auth/user-store.ts`). Unset or any other value makes it an ordinary user.
   - The founder's local `.env` sets it, so localhost behaves as before. `playwright.config.ts` sets it for the e2e server only.
   - `.env.example` defaults it to `"false"` with a warning.
   - An opt-in setting was chosen over detecting "local", because the app runs as a production build both locally and when deployed.
2. **Rate limiting uses a client IP that can't be forged, and covers every write API (§7 #5).** `lib/security/rate-limit.ts`:
   - **Trusted header.** `TRUSTED_CLIENT_IP_HEADER` names the one header the deployment's proxy sets (`cf-connecting-ip` behind Cloudflare). When it's set, `X-Forwarded-For` is ignored, and a request missing the header falls into one shared bucket. Unset (local), the first `X-Forwarded-For` value is used as before. Next only fills that header when the client didn't send one, so it can be forged.
   - **Route-wide ceiling.** Every limited route also has one, as a backstop against forged IPs. The per-client limit is checked first and only allowed requests count toward the ceiling, so one client can't lock everyone else out.
   - **Coverage.** `enforceRateLimit()` is the first statement of every POST/PUT/PATCH/DELETE handler under `app/api/v1` and `app/api/auth`, except logout. Limits, per client then route-wide, per minute:
     - login: 10 / 300
     - signup: 10 / 300
     - `/explain`: 20 / 300
     - every other write: 60 / 1,200
   - **Guard test.** A test fails if a write handler is added without a limit.
   - **Still in-process, as before.** A multi-instance deployment needs a shared store, which is a stated boundary.
   - Webhooks are not limited: their signatures are verified, and a 429 would make Stripe and Clerk retry and delay real events.
3. **`/predictions` is protected (§7 #11).** It was missing from the middleware route list, so in Clerk mode signed-out visitors got a server error instead of a sign-in redirect. A test now checks that every `app/(app)` section is in the list.
4. **No made-up data in real mode (§7 #13):**
   - **Venue.** When no source has reported a venue, real mode returns `venue: null` and the UI omits it, instead of inventing "`<city>` Arena". Mock mode keeps its placeholder; all mock data is synthetic and labelled as demo data.
   - **Pause button.** The "Pause my account" button had no click handler. It is removed rather than built, because account pause belongs to the responsible-gambling work (audit backlog #6, M15.04).
   - **Copy.** The account page and `/responsible-use` no longer promise account pause or deletion, which don't exist yet. They now point to the alert-level pause, which does.

**Not changed:**
- The `isOutdoor` flag is still a league heuristic (NFL and MLB are treated as outdoor, including domed stadiums).
- The CSP still allows `'unsafe-inline'` (§7 #12, to revisit after the Next.js upgrade).
- Mock auth must still never face the public. A deployed dev site needs Clerk or Cloudflare Access in front of it: an open founder decision.

## Engineering decision: persist user activity in Postgres (sprint stage 6, 2026-12-06)

Approved by the founder as stage 6 of the "Trustworthy Numbers, Durable Data" sprint (audit §7 #2). Until now, tracked bets, alerts and their fired history, the watchlist, prediction positions and AI-usage counters lived in server memory in every mode, including real mode, so every restart or deploy erased them. The bankroll was already in Postgres, but in the mock-auth + real-data setup it failed on a foreign key.

**Decision.**
1. **One seam, one switch.** `lib/user-activity.ts` mirrors `lib/data-source.ts`: `USE_MOCK_DATA="false"` stores in Postgres (`lib/db/user-activity.ts`); otherwise memory (`lib/mock/user-data.ts`), unchanged.
   - No page or route imports a store directly any more.
   - There is no silent fallback: a database error is an error, never quietly served from memory.
   - Rollback to memory is setting `USE_MOCK_DATA=true`, which also switches market data to mock.
2. **Who the user is.**
   - With Clerk, `session.userId` already is the `users.id` row.
   - With mock auth + real data (the founder's local setup), the session user only exists in memory, so `activityUserId()` gives it a `users` row keyed by email: the one stable identifier mock auth has. The role in that row is always `user`; mock-auth admin comes from the session (`DEMO_ADMIN_ENABLED`).
   - The timezone is mirrored into `user_profiles`, so alert quiet hours are evaluated in the user's timezone.
3. **No invented history in real mode.** The demo account's seeded bets, alerts and watchlist stay mock-mode only. A real journal starts empty.
4. **Schema.** One additive migration, `20261206070000_user_activity_persistence`, on tables that were all empty, so no data needed moving:
   - **Bets:** `bet_entries` gains the display fields the tracker shows (event, league, selection, American odds as entered). Every status change is a `bet_settlements` row, the existing audit-trail table (TRK-04). A correction is a new row; earlier ones are kept. Auto-settlement notes are recorded with the status change.
   - **Alerts:** `alerts` gains `subjectLabel` and `lastTriggeredAt`. `alert_events` gains `userId`, and its `alertId` becomes nullable with `ON DELETE SET NULL`, so deleting an alert keeps the record that it fired, as the in-memory version did. The unique `(alertId, transitionKey)` makes recording a fire idempotent.
   - **Watchlist:** one default list per user (`watchlists (userId, name)` unique), with no duplicate items (`watchlist_items (watchlistId, outcomeId)` unique).
   - **New tables:** `prediction_positions` (prices kept to 6 decimals; history as JSON) and `ai_usage_days`, whose counter increments atomically so concurrent requests can't under-count against the plan's daily quota.
5. **Notes encrypted at rest.** `notesEncrypted` always implied encryption that was never implemented. `lib/security/notes-crypto.ts` uses AES-256-GCM, with a random IV and an auth tag that rejects tampering.
   - The key is `NOTES_ENCRYPTION_KEY`, 32 bytes, base64. A note is refused, not stored in plain text, if the key is missing.
   - A note that can't be decrypted reads back as absent, with a logged warning, and never as garbage.
   - Numbers (bankroll, stakes, odds) stay plain columns, per item 6.
6. **Alert evaluation** reads alerts, last-trigger times, user email and timezone through the seam. In real mode alerts therefore survive restarts, and email and quiet hours work for database users.

**Verified.**
- **Rehearsal** on a restored copy (`edgehub_activitycheck`): migrate; 8 integration tests against real Postgres; the rollback refused while user rows existed; confirmed rollback gave a schema byte-identical to the pre-migration dump; re-apply.
- **Live:** one bet (with a note), alert, watchlist entry, bankroll and prediction position were written through the running app, the server was restarted, and all of them read back. The note was encrypted on disk. The verification rows were then removed.

**Not changed.**
- Tracked spread and total bets still don't store their line, so they can't be auto-settled. Storing and using it is a behaviour change, kept out of this storage stage.
- Ledger entries (`ledger_entries`) are still not written: nothing reads them yet.
- Mock-auth signups in real mode get a `users` row by email, but their sessions still live in memory (mock auth is local-only by design).

## Engineering decision: dependency security upgrade (sprint stage 7, 2026-12-06)

Approved by the founder as stage 7 of the "Trustworthy Numbers, Durable Data" sprint (audit §7 #1).

**Before.** `npm audit --omit=dev` reported 6 advisories: 1 critical, 3 high, 2 moderate. Next.js 14.2.35 alone was affected by 26 advisories, including:
- unauthenticated remote code execution on Windows-hosted servers (GHSA-p293-qw3h-jr36), which matches how this app runs today
- remote code execution through the image optimizer
- server-side request forgery in Server Actions and rewrites
- several denial-of-service issues

Other affected packages: zod 3 (memory exhaustion, high), Next's bundled postcss (file read, high), source-map-js, and glob/minimatch through Sentry's build plugin.

**Decision.**
1. **Next.js 14.2.35 -> 15.5.29.** No patched 14.x exists (14.2.35 is the last; every advisory's fixed range is on the 15.5 line). 15.5.29 is above every advisory range and is the smallest jump that clears them; 16.x would add unrelated breaking changes.
   - **React stays 18.3.1**, which Next 15 still accepts.
   - **Clerk stays 6.39.7** (it supports Next 15), avoiding Clerk 7's API change.
   - **Code changes:**
     - `cookies()`, route `params` and page `searchParams` are now awaited (`lib/auth/session.ts`, 5 dynamic route/page files, 3 list pages). In route handlers the await sits after the rate-limit check, which stays first.
     - `experimental.instrumentationHook` removed (the hook is on by default in Next 15); `typedRoutes` moved to the top level.
2. **zod 3.25.76 -> 4.6.7.** The only fixed line. The schemas use APIs that still work in v4. Error details now come from `z.flattenError`.
   - The response format (`code`, `message`, `details`) is unchanged.
   - Default message wording changed, for example "Invalid input: expected string, received undefined" instead of "Required".
3. **Sentry 11.0.0 -> 11.23.0** (minor), which moves its build plugin to a fixed glob/minimatch.
4. **postcss pinned via npm `overrides`.** Next 15.5.29 still bundles postcss 8.4.31, so `overrides.next.postcss = "$postcss"` makes it use the project's postcss 8.5.34 (same major, compatible).
5. **`npm audit fix`, non-breaking only**, for development tools (cross-spawn, minimatch, typescript-eslint and others).

**After.**
- `npm audit --omit=dev`: **0 vulnerabilities.**
- Full audit: 11 left (2 critical, 1 high, 8 moderate), all development-only tooling that never ships in the production build:
  - **Vitest 2.1.9 and its toolchain** (vite, esbuild, tinypool). The critical ones need the Vitest UI server or attacker-controlled worker options, neither of which is used. The fix is Vitest 5, a major upgrade.
  - **ESLint 8's file cache chain** (glob, rimraf, flat-cache). The fix is ESLint 10, also major; `next lint` is deprecated in 15.5 and the move to the ESLint CLI goes with it.

  Both are recommended as their own small follow-up, kept out of this production-security stage.

Audit snapshots before and after are in `C:\Users\decec\Desktop\EdgeHub-backups\npm-audit-*-stage7-20261206.json`.

## Engineering decision: regression testing gaps closed (sprint stage 8, 2026-12-06)

Approved by the founder as stage 8 of the "Trustworthy Numbers, Durable Data" sprint ("complete regression testing").

**What ran.** Every existing suite was run on the stage 7 commit (`a12abd8`):
- typecheck and lint
- 321 unit tests
- the 8 database integration tests, against a database built from zero by migrations
- the production build
- the 54 browser specs (mock mode)
- the line-identity validation SQL against the live database

No product regressions were found. Three gaps in the test setup were found and closed.

**1. The browser suite could test the wrong app.**
- **Problem:** it used port 3000 with `reuseExistingServer: true`, and relied on the caller to set `USE_MOCK_DATA=true`. With the real-mode app already running on 3000 (here, an orphaned process), it silently ran against that app instead: 7 specs failed for want of mock fixtures, and the specs that create data wrote it into the live database as the demo account (2 bets with settlements, 2 prediction positions, 2 alerts, 4 sign-up users).
- **Fix:** `playwright.config.ts` now always starts its own fresh server on port 3100 (`reuseExistingServer: false`), with `USE_MOCK_DATA=true` set in the config itself.
- **Cleanup:** the stray test rows were removed after a full backup (`EdgeHub-backups\edgehub-pre-e2e-cleanup-20261206.dump`, sha256 67ab1000…). It was one transaction with exact IDs and count checks; no other data was touched, and the odds history fingerprints are unchanged.

**2. CI never touched Postgres.** The integration tests skip without `TEST_DATABASE_URL`, and nothing applied the migrations, so a broken migration or a schema/migration drift would have passed CI.
- **Fix:** a new `db-integration` job with a Postgres 16 service. It applies every migration from empty, runs `prisma migrate diff --exit-code` (shown to fail on an injected drift), seeds the catalog, then runs the integration tests. The steps were replayed locally on a fresh database: all pass.

**3. Nothing automated covered real-data mode.** Real mode had only been checked by hand.
- **Fix:** `scripts/regression-real.ts` (`npm run test:real`), 54 checks against a running real-mode app; see the README. It is not in CI, which has no real data; it is a local or pre-deploy check.
- **Choices:** it is read-only except for rows it creates and then deletes by ID. It never overwrites an existing bankroll, and it calls no paid service.

**Not changed.** No application code and no schema.

## Engineering decision: updated traceability matrix and scorecard (sprint stage 9, 2026-12-06)

`AUDIT_UPDATE_2026-12-06.md` re-scores the 2026-12-05 audit after the sprint.

**Scoring rule:** the same one the audit used. A row becomes Verified only if every acceptance criterion in the requirements document is met and there is test or live evidence. Work done on a row is not enough. So rows whose sprint-related gap closed but which still have another gap stay Partial, for example M12.02 (amount wagered and losses not displayed) and M10.05 (no paper-trading journal).

**Result:**
- Verified: 3/60 → 5/60 overall; 2/19 → 4/19 for P0. The new ones are M03.01 and M12.01.
- Security findings: 7 of the 14 fixed, 1 partly fixed.

This is a documentation-only stage: no code change.


## Engineering decision: lockfile written for npm 10 (CI fix, 2026-12-06)

**Problem:** the first CI run after the sprint push failed at `npm ci`. The lockfile had been written by npm 11 (Node 24, local machine), but CI and the Dockerfile use Node 20, which ships npm 10. `@sentry/nextjs` 11 bundles `@sentry/cloudflare`, which has an optional peer dependency on vite 6–8; the project has vite 5 (through Vitest 2). npm 11 leaves that optional peer out; npm 10 requires it in the lockfile, so `npm ci` refused to install. The Docker image would have failed the same way.

**Fix:** the lockfile was regenerated in a `node:20` container (`npm install --package-lock-only`). It adds 35 optional packages (a nested vite 8 for `@sentry/cloudflare` and their platform binaries) and changes no installed version. `npm ci` passes on Node 20 and npm 11 accepts the file; `npm audit --omit=dev` shows 0 on both.

**Rule from now on:** after any dependency change, check `npm ci` on Node 20 (or regenerate the lockfile there) until CI and Docker move off Node 20. Node 20 is past end of life; moving both to Node 24 would remove the mismatch and is an open founder decision.

Also removed a duplicated `DEMO_ADMIN_ENABLED` / `TRUSTED_CLIENT_IP_HEADER` block from `.env.example` (introduced in stage 5).

## Engineering decision: server-side consent and eligibility (responsible gambling stage A, 2026-12-06)

Backlog #6, audit M15.01 and §7 #7. Before this, the age and jurisdiction confirmation was a browser checkbox the server never saw, and the `consent_events` table had no writer.

**What it does now**
- **Recorded:** at sign-up (both the mock and the Clerk flow), the user declares a state and ticks an age confirmation and a Terms/Privacy agreement. The server stores three `consent_events` rows: `age_jurisdiction` (with jurisdiction and the attested minimum age), `terms` and `privacy`, each with the policy version and the time. Append-only: confirming again adds rows; the newest of each kind counts.
- **Enforced on the server:**
  - Every page in `app/(app)` redirects to `/eligibility` until the user has a current confirmation.
  - Every `/api/v1` handler returns `403 ELIGIBILITY_REQUIRED`. A coverage test fails the build if a handler skips the check.
  - It is re-evaluated per request against the current rules, so a policy version bump or a tightened rule takes effect immediately.
- **Exempt from the check, on purpose:** the consent route itself; the billing portal (someone locked out must still be able to cancel); the tracker export (and take their data).

**Founder decisions taken with the recommended defaults** (the founder asked to start stage A without answering them; both are reversible settings or one-line changes):
1. *Collect a self-declared state now:* yes, stored; no state is refused until counsel provides a list.
2. *Existing accounts:* confirm at the next login. Effect locally: the demo account in real-data mode is sent to `/eligibility` once.

**Rules are settings, not code:** `ELIGIBILITY_MIN_AGE` and `ELIGIBILITY_ALLOWED_JURISDICTIONS`, both empty by default. With no minimum age the wording is "I meet the applicable age requirement where I live". A malformed value raises an error instead of being ignored, because dropping a rule silently is the unsafe failure. No date of birth or ID is collected (data minimization); this is self-attestation, not verification. Real age or identity verification would need a vendor and a counsel decision.

**Policy versions** (`TERMS_VERSION`, `PRIVACY_VERSION`, `ELIGIBILITY_VERSION` in `lib/compliance/eligibility.ts`) are shown on the Terms and Privacy pages from the same constant, so the version a user agrees to is the one displayed. Bumping one sends every user back through the gate. The privacy page now lists the self-declared state and confirmations; it stays v1.0 because no one had agreed to any version yet (0 consent rows).

**Where records live:** Postgres whenever data is real (`USE_MOCK_DATA="false"`) or auth is real (Clerk), so a real person's agreement survives restarts. Memory only in the mock prototype, where the shared demo fixture counts as confirmed so the prototype stays browsable. No fallback between the two.

**Not in this stage:** geolocation or IP checks (counsel/vendor decision); a free full-data export (stage B; the CSV tracker export is still Pro/Elite-only, which the requirements say safety and privacy features must not be); withdrawal of consent (it becomes account deletion in stage B).

**Process note:** regenerating the Prisma client needed the old real-mode app and the ESPN watcher stopped, since both held its engine file. Both were restarted on the new build afterwards.

## Engineering decision: full data export and account deletion (responsible gambling stage B, 2026-12-06)

Backlog #6, audit M15.03 and §7 #8. Before this, users could export only their tracked bets as CSV (Pro/Elite only), and could not delete their account at all; the privacy page said deletion could be "requested".

**What it does now**
- **Export:** `GET /api/v1/account/export` returns one JSON file with every row stored about the user, notes decrypted:
  - profile, plan and subscription status, entitlement, confirmations
  - bets with legs, settlements and ledger
  - prediction positions
  - alerts and their full history
  - watchlists, saved views, bankroll
  - AI usage and AI analyses
  - audit-log actions the user took
  - Free on every plan. The CSV tracker export remains a Pro/Elite convenience feature; data portability no longer depends on it.
- **Deletion:** `DELETE /api/v1/account`. The user types their email to confirm. In Postgres, every user-owned row (20 tables) is deleted in one transaction. Admin audit-log rows naming the user as actor are kept with the actor removed, and an `account.deleted` audit row records the event by row ID only, without the email. Market and odds data are never touched. In mock mode the memory stores and the mock sign-in are cleared, and the sign-in cookie is removed.
- **Refused:**
  - The shared demo fixture.
  - A wrong confirmation.
  - A live Stripe subscription (`active`, `trialing`, `past_due`, `unpaid`): it would keep billing a deleted account, so the user cancels in Billing first.
- **Both work behind the eligibility gate.** They are exempt from the stage A check, and the `/eligibility` page shows them, so a locked-out user can still take their data or leave.
- **Clerk:**
  - After the local data is gone, the Clerk user is deleted through Clerk's API. If that fails, the data stays deleted and the user is told to contact support; signing in again would only create an empty account.
  - The `user.deleted` webhook now runs the same deletion, for accounts deleted from Clerk's own screen. It leaves the data and flags the account if a Stripe subscription is still live.
  - Neither path has been run against a real Clerk account (audit #14).
- **Coverage guard:** `lib/account/account-coverage.test.ts` derives every user-owned model from `prisma/schema.prisma` and fails if one is missing from the export or the deletion. It was shown to fail for a dropped table and for a newly added model.

**Founder decision recorded:** when a self-excluded user deletes their account, a one-way hash of their email is kept so the exclusion survives a new sign-up. Self-exclusion arrives in stage D. `deleteAccount` marks the single place where that step will go; today nothing is kept, because no account can be self-excluded yet.

**Choices**
- **Hard delete, at once.** No grace period: it is what the user asked for, and the export comes first on the same screen. A grace period or a legal retention schedule (e.g. for tax records) is a counsel question. The deletion code is one function, so a delay could be added around it.
- **Consent records are deleted with the account.** They are personal data, and after deletion there is no account left to be eligible.
- **"Ledger entries are immutable"** (schema comment) still holds while the account exists; it does not override deletion at the user's request.
- **Privacy page** wording now describes the real controls (download, self-service deletion). It stays v1.0 because the change describes controls rather than what is collected, and no real user has agreed to a version yet.

**Real-mode check:** `npm run test:real` signs up a throwaway account, confirms, adds a bet, exports it, deletes the account, and checks that no row remains. It also removes its own `account.deleted` audit row, so the database is left exactly as it was.

## Engineering decision: spending and loss limits, and losses shown outright (responsible gambling stage C, 2026-12-07)

Backlog #6, audit M15.02 (plus the M12.02 gap: amount wagered and losses were not displayed).

**Founder decision (2026-12-07): limits warn and are recorded; they never block.** EdgeHub can't stop a bet at a sportsbook, and refusing to log a bet that was already placed would only hide real losses. This is stated wherever a limit appears, with a pointer to the sportsbook's own limits for a hard stop and the NCPG helpline (1-800-522-4700, the number the site already used).

**What it does**
- **Four limits, each optional, on every plan:** weekly and monthly spending, weekly and monthly losses. Set on the Account page or with `PUT /api/v1/account/limits`.
- **Rolling windows:** "week" is the last 7 days and "month" the last 30. Calendar periods reset on a fixed day and are easier to game.
- **What counts:**
  - Spending is the stakes of tracked bets and prediction positions placed in the window. Voided bets are excluded, because the stake came back.
  - Losses are the net result of what *settled* in the window, never below zero.
  - A limit is reached at the amount, not only above it.
- **Tighten now, loosen later:** a new or lower limit applies at once. Raising or removing one waits 24 hours, and the old limit keeps applying, and keeps warning, until then. Tightening cancels a pending loosening.
- **Warn and record:**
  - Each logging or settling route (bet, position, CSV import, manual settle, auto-settle) returns `limitWarnings`, and writes a `rg_limit_events` row per reached limit with the trigger and the bet or position ID.
  - Auto-settle checks only when it actually settled something. The tracker page calls it on every visit, and the e2e test caught it recording a duplicate event per page view.
  - A banner shows on the tracker, portfolio and dashboard while a limit is reached.
- **M12.02:** Portfolio has a "Money in and out" table: wagered, won, lost and net for 7 days, 30 days and all time. It covers the same activity the limits count, so the two always agree.

**Storage:** two new user-owned tables, `rg_limits` (one row per user, kind and period) and `rg_limit_events` (append-only). Both are Postgres in real data mode and memory in mock mode, like the rest of user activity. Both are in the account export and deletion; the stage B coverage test failed until they were added, as designed.

**Not done**
- Bets settled in the background by the ESPN watcher don't record a limit event at that moment. The banner is computed live, so the warning still shows on the next page view, and the next user action records the event.
- No email or push notification when a limit is reached. Notifications are their own channel decision.
- No deposit limits. EdgeHub holds no money.

**Process note:** regenerating the Prisma client needed the app and the ESPN watcher stopped again. Both were restarted on the new build.

## Engineering decision: cool-off, self-exclusion and session reminders (responsible gambling stage D, 2026-12-07)

Backlog #6, audit M15.04. This replaces the "Pause my account" button that did nothing (removed in the sprint, §7 #13).

**What it does**
- **Cool-off:** 24 hours, 7 days or 30 days. **Self-exclusion:** 6 months, 1 year or permanently. Started from Account (or `POST /api/v1/account/break`), with a "can't be ended early" confirmation.
- **No way out early:** there is no end action. A new break is accepted only if it ends later than the current one, or turns a cool-off into a self-exclusion. The rows are append-only (`rg_breaks`).
- **Coming back after a self-exclusion is a choice, then a wait:** access stays closed after the end date until the user asks to return, and then for another 24 hours. A cool-off simply ends.
- **Closed during any break:**
  - pages: dashboard, opportunities, markets, analyzer, prediction markets, alerts. They send the user to `/break`, which says what is closed and until when.
  - APIs: opportunities, AI explanations, the live stream, creating alerts, adding to the watchlist, and checkout (no upgrades sold during a break). They return 403 `ON_BREAK`.
  - alert delivery: held like quiet hours. Nothing is shown, sent or recorded, and nothing is queued for later.
- **Open during a break:** tracker and portfolio (logging and settling bets that were already placed is record-keeping, and hiding losses would be worse), learn, account settings, limits, data export, account deletion, cancelling a subscription and listing, pausing or deleting alerts.
- **Coverage test:** `lib/rg/break-coverage.test.ts` fails if any page or route that reads odds or opportunities (imports `lib/data-source`) is neither guarded nor listed as exempt with a reason (admin page; simulate-tick dev tool).
- **No marketing email exists today**, so there is none to suppress. Whoever adds marketing email must check `getBreakStateFor` first.
- **The shared demo account can't take a break:** it would lock every visitor out.

**Founder decision (2026-12-06): keep the hash.**
- When a self-excluded user deletes their account (Account page or Clerk's `user.deleted` webhook), `rg_excluded_emails` keeps an HMAC-SHA256 of the lower-cased email and the exclusion's end date. Nothing else is kept, and the row isn't linked to any user.
- Any account with that email starts self-excluded until the same date. This is checked on every status read, so it covers every sign-up path without hooks.
- **Keyed, not plain:** a plain hash of an email can be reversed by hashing guessed emails. The key is `EXCLUSION_HASH_KEY`; the local `.env` has a generated one, not in git.
- **Missing key in real data mode:** deleting a self-excluded account is refused (503 `EXCLUSION_NOT_KEPT`) and nothing is deleted. Deletion must not become a way out of a self-exclusion. The Clerk webhook keeps the data and reports it instead.
- **If the key changes or is lost,** carried-over exclusions stop matching. Keep it in the secrets manager.
- A cool-off isn't carried over; it is short and its data goes with the account.

**Session reminder.** After 60 minutes of use (30, 60, 120 or never, chosen on Account), a notice says how long the user has been here, with "Take a break" and "Keep going". It is kept in the browser (localStorage for the setting, sessionStorage for the start time), not on the server: it is a reminder, not a control.

**Not done**
- Breaks cover EdgeHub only; they can't reach sportsbooks or state programs, and the copy says so.
- Breaks aren't pushed into Clerk, so a user on a break can still sign in. That is deliberate: export, deletion and the tracker stay available.
- No support-side override. Ending a break early isn't possible for anyone, by design.

**Test note:** the e2e breaks spec sends its own `x-forwarded-for` so its four signups don't trip the shared per-client signup limit (10 a minute) in the full run. The limiter is unchanged.

**Process note:** regenerating the Prisma client needed the app and the ESPN watcher stopped again. Both were restarted on the new build.

## Engineering decision: spread and total bets settle themselves from their recorded line (2026-12-07)

Backlog #2 leftover (audit M12.01 gap). Until now, spread and total bets were never auto-settled: the bet stored no line, so won, lost or push couldn't be worked out without guessing (see the 2026-09-28 settlement note above).

**What it does**
- **Storage:** two optional columns on `bet_entries`: `selectionSide` and `line`, from the bettor's side as the outcome is offered. Spread: `home`/`away` and that side's own line ("Ravens +3.5" on the away team is `away`, `3.5`). Total: `over`/`under` and the total. This is the same value `OutcomeView.point` already carries (`lib/markets/outcome-views.ts`), so the Analyzer stores exactly what the user saw.
- **Capture:**
  - Analyzer "Track this bet": side and line taken from the outcome, automatically.
  - Manual tracker form: optional team or over/under, and line, for spread and total.
  - CSV: optional `side` and `line` columns. Files without them import as before, and the export now includes them so it re-imports.
  - API: `POST /api/v1/tracker` accepts `side` and `line`. A side that doesn't fit the market, or a side without a line (or the reverse), is refused with a reason.
- **Settlement (`lib/tracker/bet-line.ts`, `lib/tracker/settlement.ts`):** spread margin = the side's score difference + line; total = the score sum against the line; above 0 won, below lost, exactly 0 push. Same confidence tiers as moneyline: an exact event match (Analyzer bets) auto-confirms; a fuzzy name match (manual and CSV bets) is only suggested for one-click confirmation (founder threshold 0.9, unchanged).
- **Never guessed:**
  - no recorded line: settled by hand, as before (every existing bet);
  - quarter lines (e.g. −3.25): they split the stake across two lines, which the tracker doesn't model;
  - a recorded side the selection's own label contradicts (side `home` on "Ravens +3.5" when the Ravens are away; "Under" recorded as over): reported as `line_conflict`;
  - no final score.

**Existing data:** the live database has no tracked bets, so nothing to backfill. Existing and future bets without a line are unchanged. Lines are not parsed out of free-text selection labels: a label like "Celtics -3.5" usually means what it says, but "usually" isn't good enough for someone's money. The mock demo's seeded bets are already settled and were left as they are.

**Found while verifying, not changed here:** in real data mode, games become final only through `npm run ingest:results` (Odds API scores), part of the ingest loop that is currently stopped. All 60 games in the local database are still "scheduled", so no bet of any kind, moneyline included, can auto-settle in real mode until results ingestion is scheduled (audit §7 #9, waiting on hosting). ESPN's final scores are deliberately not used for settlement (2026-12-05 decision: cross-check only).

**Process note:** regenerating the Prisma client needed the app and the ESPN watcher stopped again; both were restarted on the new build.

## Engineering decision: the bet ledger is written and reconciles (backlog #11, 2026-12-07)

Audit M12.04 groundwork (`ledger_entries` existed but nothing wrote to it) and the M12 acceptance criterion "settlement and financial calculations reconcile".

**What it does**
- **Entries,** immutable, in both data modes (`lib/ledger/entries.ts`, shared by the Postgres and memory stores):
  - `stake`: −stake when a bet is logged, effective at the time it was placed;
  - `settlement`: what came back for won, lost (0), push or void;
  - `cash_out`: cash received for a partial or full cash-out;
  - `correction`: when a result changes (a user correcting it, or re-opening the bet), the earlier credit is reversed by a new entry before the new result is booked. Nothing is edited in place.
- **Written in the same transaction** as the bet or settlement row, so the bet and its ledger can't disagree after a crash.
- **Invariant,** for every bet in every state: the entries add up to net profit minus the stake still at risk (open: −stake; partial cash-out: what came back minus the full stake). `reconcile()` lists any bet that breaks it, including a bet with no entries.
- **`npm run ledger -- check`** reports bets that don't reconcile (exit 1 if any). **`npm run ledger -- backfill`** is a dry run for bets logged before the ledger existed; `--apply` writes them, only for bets with no entries, and is safe to run twice.
- **Order:** a new `seq` column (auto-increment) keeps entries in the order they were written. A correction and the result that replaces it share a timestamp, and random IDs don't sort. Found by the integration test.
- **Export and deletion:** already included the table; now ordered by `seq`. The memory store's export and deletion include it too.

**Existing data:** the live database has no tracked bets, so the backfill had nothing to do (dry run: 0). The table was empty before.

**Not done (next):** deposits, withdrawals and fees (M12.04). They need entries that aren't tied to a bet; `betEntryId` is required today, so that is a schema decision for its own stage. Prediction-market positions don't write ledger entries yet; their table is separate, and so is that decision. Nothing reads the ledger in the UI yet: Portfolio figures still come from the bets, and the ledger is the cross-check.

**Fixed while verifying:** a time bomb in the stage C test addition to `lib/db/account.integration.test.ts`. Its bet was dated 2026-12-01, so after 2026-12-08 00:00 UTC it fell outside the 7-day limit window and no limit event was recorded. It is now dated when the test runs.

## Engineering decision: deposits, withdrawals and fees in the ledger (audit M12.04, 2026-12-08)

M12 acceptance: "deposits are not profits".

**Founder's choice:** the bet link on `ledger_entries` becomes optional, so cash movements live in the same ledger as bets (instead of a separate table). Bet entries are unchanged, and the bet link keeps its delete rule (`RESTRICT`).

**What it does**
- **Types:** `deposit` (+), `withdrawal` (−) and `fee` (−). Signed from the sportsbook account's side, like the bet entries.
- **Recorded by the user** on Portfolio ("Deposits, withdrawals and fees"), or with `POST /api/v1/tracker/cash`. The sportsbook and the date are optional; a date can't be in the future; amounts are in whole cents, up to $1,000,000. Today's date stores the current time; an earlier day stores local noon. The first version sent 12:00 UTC, which refused deposits dated today before noon UTC; the e2e test caught it.
- **Immutable:** a mistake is undone by a reversal, an entry of the same type with the opposite amount that points at the original (`reversesId`). Each entry can be reversed once; this is enforced by a unique index, so two simultaneous clicks can't both reverse it, and an integration test runs that race. A reversal can't itself be reversed: record the movement again instead.
- **Kept apart from results:** the betting figures, limits, bet reconciliation and backfill ignore cash rows. Portfolio shows deposited, withdrawn and fees next to the all-time betting result, plus "result after fees" (betting result minus fees). Deposits and withdrawals never appear as a win or a loss.
- **Account data:** export and deletion already covered the whole table and include cash rows; the memory store matches.
- **Guards:** the route has the same eligibility and write rate-limit guards as the other tracker routes (both coverage tests pick it up).

**Not done:** nothing is read from sportsbooks; it is the user's own record. There is no balance per sportsbook: we don't know the starting balance, and "balance" would suggest data we don't have. Prediction-market positions still have no ledger entries.

## Engineering decision: prediction-market positions in the ledger (2026-12-08)

Follows the cash-movements stage, so every money figure the app tracks now has ledger entries.

**What it does**
- **Same entries as a bet:** a Kalshi or Polymarket position writes a `stake` entry when logged, and `settlement`/`correction` entries when its result changes, from the same `settlementEntries()` rule. They are written in the same transaction as the position (Postgres) or the same call (memory store).
- **One owner per row:** new nullable `predictionPositionId`, with a database CHECK that a ledger row belongs to at most one bet or one position. A row with neither is a cash movement. Deleting a position that has ledger rows is refused (`RESTRICT`, as for bets); account deletion and the `test:real` cleanup delete the ledger rows first.
- **Invariant:** a position's entries add up to −stake while open, otherwise its net profit. There is no cash-out for positions, so nothing is ever partly at risk.
- **Tools:** `npm run ledger -- check` now also reports positions, and `backfill` covers positions logged before this change. The settle date is taken from the position's last status change.
- **Unchanged:** position settlement figures, the Predictions page, limits and Portfolio. Bet reconciliation and cash totals ignore position rows.

**Existing data:** no positions in the live database; backfill dry run 0.

## Engineering decision: closing-line value (CLV) captured from our own snapshots (2026-12-08)

Before this, a bet's closing price was only ever set by hand (when settling through the API), so Portfolio's CLV average was almost always "unavailable".

**What it does** (`lib/clv/capture.ts`, pure; `lib/db/clv.ts` against Postgres)
- **The closing price** is the last price the bettor's own sportsbook showed for the same side before the game started, read from `odds_snapshots`. It is recorded only when the comparison is fair:
  - the bet is linked to the game by its exact event id (the same bar as auto-settlement's 1.0 confidence; a fuzzy name match isn't enough);
  - the bet was placed before the start, so live bets are excluded;
  - the last snapshot is **within 60 minutes of the start**;
  - for a spread or total, the book closed at the bet's own line. If the line moved, the prices are for different bets.
- Otherwise the bet is marked **unavailable, with the reason**: not linked, live bet, no line recorded, side unclear, no price, price too old, or line moved. It is never a guess or a zero.
- **When:** each bet is checked once, 15 minutes after its start, on the user's next Tracker visit (in the existing auto-settle call; a capture error is logged and never blocks settlement) or by `npm run clv -- capture`. `--recheck` re-examines bets marked unavailable.
- **The user's own entry always wins:** a closing price entered by the user is marked `closingSource = "user"` and never overwritten. Capture's write is conditional, so a concurrent user entry still wins. Existing closing prices were marked `user` by the migration.
- **Provenance** on `bet_entries`: `closingSource`, `closingSnapshotId`, `closingObservedAt`, `closingCheckedAt`, `closingUnavailableReason`.
- **Tracker:** a new CLV column shows the CLV percentage and where the closing price came from, or "Unavailable" with the reason, or "Checked after the game starts".

**Why the 60-minute window:** the measurement that set this rule, on the live data: with ingestion stopped, the median last pre-start snapshot is **18 hours** before the start, and 2,266 snapshots were taken after games started (live prices). Without a freshness rule, a day-old price would be reported as the close. Until odds ingestion runs on a schedule (waiting on hosting, audit §7 #9), most real bets will honestly show "unavailable: too early".

**Mock mode:** nothing is captured; the mock store has no snapshots, and a closing price is never invented. Mock bets show "Checked after the game starts" unless the user enters a closing price.

## Engineering decision: scheduled odds and results ingestion on a credit budget (2026-12-08)

Unblocks real-mode auto-settlement (games only become final through results ingestion) and CLV capture (which needs a price within 60 minutes of each start).

**Founder decision:** stay on the Odds API free plan (500 credits a month), and spend credits on tracked bets first. Nothing is purchased or deployed.

**The numbers that drove it** (Odds API docs, read 2026-12-08):
- Odds for one league with our 3 markets and 4 bookmakers cost 3 credits (the bookmakers count as 1 region), and nothing when no games come back.
- Scores with `daysFrom` cost 2 credits.
- A pre-start pull for every start time, plus results, needs about 1,500–1,800 credits a month. That is 3–4 times the free plan.
- The key had 256 credits left. The paid tier above free is 20,000 credits for $30 a month.

**What it does** (`lib/ingest/schedule.ts` pure planner; `lib/ingest/scheduler.ts` runner; `npm run ingest:schedule`)
- **Every 5 minutes, in priority order:**
  1. results for leagues with a tracked open bet whose game should be over (2.5+ hours after the start, within the 3-day scores window; retried every 2 hours);
  2. an odds pull 10–50 minutes before a tracked game starts, unless an earlier pull already falls within its closing window;
  3. one refresh per league per day, which is how new games appear;
  4. pre-start pulls for games nobody has bet on, only within the first three quarters of the day's budget.
- **Budget:** each day may spend what's left above a reserve (default 25), spread evenly until the quota resets. The docs don't state the reset date; it is on the account page and can be set as `ODDS_API_QUOTA_RESET_DAY`. When it's unset, 30 days is assumed, which can only under-spend.
  - Spend is counted from each run's recorded cost, the provider's own `x-requests-last` header. A failed call is counted at full price, since it may still be charged.
  - A league whose last pull cost 0 (off-season) is planned at 0.
- **After each tick, at no credit cost:** derived snapshots and the realtime tick (as `npm run ingest` does), and CLV capture for all users. Settlement still happens on each user's Tracker visit, as before.
- **`ingestion_runs`** gains `kind`, `league` and `creditsUsed`, so the scheduler knows when each league was last pulled and what has been spent.
- **Runs on this machine only,** like the ESPN watcher, and only while it's running. `--once` runs one tick; `--dry-run` shows the plan without calling anything.

**What to expect on the free plan:** with 256 credits left and the reset date unknown, the budget is 7 credits a day. Tracked bets come first; daily refreshes rotate through the leagues as budget allows. Most games nobody has bet on won't get a CLV-grade closing price. Raising `ODDS_API_MONTHLY_CREDITS` after an upgrade is the only change needed.

**Known limits:**
- `x-requests-last` reports the last request only. If the HTTP client retried within one run, earlier attempts aren't counted, so the recorded spend can be low. The budget re-reads the provider's `x-requests-remaining` after every successful call, which corrects it.
- Settlement isn't triggered by the scheduler; it runs on the next Tracker visit, unchanged.

## Engineering decision: the scheduler settles bets on finished games; settlement is locked per bet (2026-12-08)

Follows scheduled ingestion: results arrived on a schedule, but bets settled only when the user next opened the Tracker.

**What it does**
- **Every tick** (`lib/ingest/scheduler.ts` `settleFinishedGames`), at no credit cost, the scheduler finds open tracked bets on games that are final (started within the last 7 days). It settles them for each user with the same code as a Tracker visit (`runAutoSettlement`):
  - only an exact event match settles itself;
  - everything else stays for the user's review;
  - the same responsible-gambling check runs afterwards (`checkLimitsAfter(..., "auto_settled")`, RG stage C).
- Running every tick, rather than only after a results pull, also settles games that became final while the scheduler was stopped.
- **Real mode only:** if `USE_MOCK_DATA` isn't `"false"`, the step is skipped with a reason. Auto-settlement goes through `lib/user-activity.ts`, which would otherwise use the in-memory store.

**Bug fixed (found while designing this):** `settleTrackedBet` didn't lock the bet. Until now only one process ever settled bets; with the scheduler, a Tracker visit and a tick can settle the same bet at the same moment. Both would read it open, and its ledger, and settle it twice, crediting the ledger twice.
- The settlement transaction now takes a row lock (`SELECT ... FOR UPDATE`) first. Prediction positions do the same.
- Automatic settlement passes `onlyIfStatus: "open"`, so whichever process comes second does nothing.
- An integration test runs the race five times and requires exactly one settlement each time. With the lock removed, it fails (two settlements), so it does test the race.

**Test fixture fixed:** the CLV integration test created a game without its two teams, which no real game has (ingestion creates them together, and all 60 live games have both). Market views can't be built for such a game, so the shared scratch database broke settlement in the scheduler test. The fixture now has both teams.

**Unchanged:** a user on a break (RG stage D) still has bets settled. A result is a fact about a bet already placed, not new gambling activity. The Tracker visit still settles too, as before.

## Engineering decision: a data-status banner on every signed-in page; outages make quotes unavailable in real mode (audit M09.03, 2026-12-08)

**Gap closed:** provider outages and stale prices were visible only on the admin console. Since the 2026-12-08 decision to stay on the free Odds API plan, prices are refreshed a few times a day, not continuously, so most of the time they aren't live. Users deserve to be told that plainly, not left to read the per-quote badges.

**What users see:** a one-line banner under the top bar on every signed-in page (`components/data-status/data-status-banner.tsx`, mounted in `app/(app)/layout.tsx`):
- **Provider down** (red): the odds provider's circuit breaker is open. Prices aren't updating, results may be late, and it gives the time of the last successful update.
- **Prices aren't live** (amber): some league with scheduled upcoming games had its prices last fetched more than 10 minutes ago, or never. The limit is the existing `HARD_EXPIRY_SECONDS`, after which a quote is "stale" and leaves every ranking. The banner lists each such league with its age ("NFL 2 h ago").
- **Both warnings** tell the user to check the price at the sportsbook before betting.
- **Nothing** while prices are live and the provider answers. A league with no upcoming games isn't mentioned.

**Why "last fetched", not the quote's `observedAt`:** `observedAt` is when a bookmaker last *changed* a price. A price fetched a minute ago can have an `observedAt` from yesterday and still be current. Every fetch stores a snapshot with `fetchedAt`, so the newest `fetchedAt` across a league's upcoming games is exactly when the prices on screen were fetched. It needs no run tags, which older ingestion runs don't have.

**Bug fixed (same requirement):** real-mode market views never passed the provider's state into `computeFreshness`. The demo store did, and `computeFreshness` documents that an outage takes priority ("never let a suppressed source pass as current"). So with the circuit breaker open, a quote fetched just before the outage could still show as current and be ranked. `loadMarketViews` now reads the breaker (one extra small query, alongside the existing one), and while it is open every quote is "unavailable". A mutation check confirmed the integration test fails without this.

**Demo mode:** `getDataStatus` returns "ok", because demo prices are generated on each request and no outage is simulated.

**If the check fails:** the banner renders nothing rather than taking the page down; per-quote badges still show each price's age.

**Left alone:** the top bar's "Live" dot. It reports the real-time push connection, not price age (its tooltip says so), and the banner now covers price age. Renaming it is a separate, small wording decision.

## Engineering decision: per-request CSP nonce; no inline scripts; every page rendered per request (audit §7 #12, 2026-12-08)

**Reverses** the Section 14 QA decision recorded in `middleware.ts`. Back then, a nonce broke the pages Next pre-built at build time (their nonce could never match the request's), so `script-src` kept `'unsafe-inline'`.

**Founder decision (2026-12-08):** nonce everywhere, every page rendered per request. Chosen over two alternatives:
- nonce on dynamic pages only, with `'unsafe-inline'` kept on the pre-built public pages (`/login` among them);
- recording the finding as an accepted risk.

**What it does**
- **`lib/security/csp.ts`** builds the policy around a fresh 128-bit nonce: `script-src 'self' 'nonce-…' 'strict-dynamic'`. That means no `'unsafe-inline'` and no `'unsafe-eval'`; `'strict-dynamic'` lets the trusted scripts load the app's own chunks. Every other directive is unchanged. `style-src` still allows inline styles (React style attributes, next/font); the finding is about scripts.
- **`middleware.ts`** sets the policy on the request as well as the response. Next reads the nonce from the request's `Content-Security-Policy` header and puts it on every script it renders, confirmed in `next/dist/server/app-render/app-render.js` (lines 108–109). ClerkProvider reads it from the same place (`x-nonce` is set too).
- **`app/layout.tsx`** sets `export const dynamic = "force-dynamic"`. Ten pages were pre-built before: `/`, `/login`, `/pricing`, `/calculator`, `/faq`, `/methodology`, `/privacy`, `/terms`, `/responsible-use` and not-found. Now `.next/prerender-manifest.json` lists none.

**Cost:** those ten pages render on each visit instead of being served as static HTML. That's a few milliseconds of server work, and their HTML can't be cached at a CDN.

**Proof it holds:** the e2e spec checks every pre-built-before page, `/signup` and a 404:
- every `<script>` in the raw HTML carries the response's nonce;
- the nonce changes per request;
- in a real browser, Next's client boots with no CSP violation.

With per-request rendering removed (mutation check), it fails on exactly the ten formerly static pages, the same way the earlier attempt broke.

**Unchanged, and still open:** with `AUTH_PROVIDER=clerk`, Clerk's scripts and API live on Clerk's domains, which `connect-src`/`img-src`/`frame-src` don't list (they didn't before either). Clerk mode was never run against a real account (finding #14). Before turning it on, add Clerk's domains, using Clerk's `createContentSecurityPolicyHeaders` as a reference.

## Product decision: the top-bar dot says "Connected", not "Live" (2026-12-08)

**Founder decision.** The dot reports the page's update connection (the `/api/v1/stream` event source), which refreshes the page when new prices arrive and shows alert toasts. It said "Live" whenever that connection was open, even when the prices were hours old. That's normal on the free data plan, and it sat right beside the data-status banner's "Prices aren't live".

- **States are now** Connected / Connecting / Offline.
- **The tooltip** explains that price age is shown on each price and in the banner.
- **The Alerts page subtitle**, which pointed users to "the Live indicator", now says new triggers appear without reloading while the top bar says Connected.
- **Rejected alternative:** showing "Live" only while prices are fresh. It would make the dot depend on data age as well as the connection, and the banner already covers price age.
