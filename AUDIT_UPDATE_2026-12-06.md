# EdgeHub: traceability matrix and scorecard, updated after the Foundation Stabilization Sprint

Update date: 2026-12-06 · Repository at commit `0f75900` (branch `main`, clean, not pushed) · Sprint stage 9 of 9. · **Superseded in part by `AUDIT_UPDATE_2026-12-07.md`** (backlog #6: M12.02 and M15.01–M15.04, security findings #7 and #8).

This updates **`EdgeHub_Audit_2026-12-05.md`** (in Downloads; baseline commit `6764a58`), scored against the same requirements document (`Betting_Platform_Claude_Audit.md`, unchanged). It uses the same seven statuses and the same rule: **Verified** means confirmed by passing tests that exercise the requirement, or by watching it work on live data. A status moves only if the requirement's acceptance criteria are now met, not merely because work was done on it.

**Evidence run today, on `0f75900`:**

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | Clean |
| `npm test` (unit) | 321 passed |
| Database integration tests, on a database built from zero by migrations | 8/8 |
| Playwright e2e (mock mode, isolated server) | 54/54, at stage 8 on the same application code |
| `npm run test:real` against the real-mode app and live database | 54/54 |
| `npm audit --omit=dev` | 0 vulnerabilities |

---

## 1. Summary

| | 2026-12-05 | 2026-12-06 |
|---|---|---|
| Verified requirements, all | 3 of 60 (5%) | **5 of 60 (8%)** |
| Verified requirements, P0 | 2 of 19 (11%) | **4 of 19 (21%)** |
| Weighted (Partial = half; context only) | 24% overall, 39% P0 | 26% overall, 45% P0 |
| Security findings open, of 14 | 14 | **6 open, 1 partly fixed, 7 fixed** |
| Launch-blocking security findings open | 7 (plus #10, your call) | **3** (#7 consent, #8 deletion/export, #9 scheduler/backups), plus #10 licensing, still your call |
| Production dependency advisories | 6 (1 critical) | **0** |

**Newly Verified:**
- **M03.01** (normalize odds, lines and selections). This was the audit's integrity blocker.
- **M12.01** (bet journal). It was blocked only by persistence.

**Why only two moved.** The sprint was deliberately about foundations, not new features. Several Partial rows lost their sprint-related gap but still have another, unrelated gap. For example, the prediction-markets portfolio (M10.05) now persists but has no paper-trading journal. The 2026-12-05 audit estimated that about 9 rows could move by fixing three cross-cutting issues. Two of those issues were in this sprint: persistence and line equivalence. The third, server-side safety records (M15), was not.

**The headline is integrity, not coverage.** The numbers the product shows (best price, edge, EV, consensus) now compare only like with like. User records survive restarts and are isolated per user. The shipped dependencies have no known advisories. The largest coverage gaps (M02, M07, M08) are unchanged, because they still wait on the player, stats and injury provider decision.

---

## 2. What the sprint changed

| Stage | Commit | What it did | Requirements or findings |
|---|---|---|---|
| 1–3 | `b531590` | Spread and total markets keyed by their actual line. Consensus, de-vig, best price, edge and EV compare only same-line quotes. 9,252 historical snapshots moved into 276 line markets; 118 legacy mixed-line markets were suspended; no history was deleted. | M03.01, M03.03 (alternate lines); §7 #3 |
| 4 | `5ac5e62` | Odds API client: timeout, bounded retry with backoff and jitter, 429 handling, quota parsing, key redaction. | §7 #6; M09.03 (ingestion side) |
| 5 | `ee57f02` | Demo-admin is off unless explicitly enabled. Trusted client-IP header option. Rate limits on login, signup, AI explanation and every write API. `/predictions` protected. Made-up venue removed. Non-functional Pause button removed. | §7 #4, #5 (partly), #11, #13; M01.01 acceptance violation; M15.04 misleading UI |
| 6 | `923d4b5` | Bets, settlements, prediction positions, alerts and alert history, watchlist, bankroll and AI daily quota stored in Postgres in real mode. Notes encrypted at rest. Mock mode unchanged. | §7 #2; M12.01, M12.02–04 (persistence), M10.05 (persistence), M05 quota |
| 7 | `a12abd8` | Next.js 14.2.35 → 15.5.29, zod 3 → 4, Sentry 11.23, postcss forced to a patched version. | §7 #1 |
| 8 | `0f75900` | E2e suite isolated (own port, mock mode). CI job running migrations from empty plus the database integration tests. Real-mode regression script (`npm run test:real`). | Test coverage for all of the above |

Decisions and rollback steps for every stage are in `DECISIONS.md` and `REVERT_LOG.md`. The restore tags are `pre-line-equivalence`, `pre-odds-api-hardening`, `pre-deployment-safety`, `pre-user-activity-persistence`, `pre-dependency-security` and `pre-regression-testing`.

---

## 3. Updated requirements traceability matrix

V = Implemented and verified · U = Implemented but unverified · P = Partial · M = Missing · B = Blocked. **Bold status** marks a change since 2026-12-05. For rows marked "unchanged", the 2026-12-05 evidence and gap still stand; I re-checked the ones the sprint touched.

### M01: Sports intelligence dashboard

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M01.01 | P0 | P | P | The module acceptance criteria forbid substituting data. The made-up `"{city} Arena"` venue was removed in stage 5: venue is now `null` when ESPN has none, and the UI shows nothing (`lib/db/queries.ts`, `lib/types.ts`, unit test). | Only games that have odds markets appear; no schedule screen; postponed and canceled games are not shown |
| M01.02 | P0 | P | P | Unchanged | Player search, game previews, matchup history |
| M01.03 | P0 | P | P | Unchanged | Injuries and lineups (M07) |
| M01.04 | P1 | P | P | Unchanged | Configurable widgets |
| M01.05 | P1 | M | M | Unchanged | Research summaries |

### M02: Player prop research
M02.01 to M02.04 (P0, P0, P1, P1): all **Missing**, unchanged. They are blocked in practice by the player and stats provider decision.

### M03: Cross-platform odds comparison

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M03.01 | P0 | P | **V** | **Line equivalence fixed (stages 1–3).** Each spread and total line is its own market. Consensus, de-vig, best price, edge and EV use only same-line quotes, and spread direction is normalized for home and away. Every acceptance criterion is now met: equivalent lines and selections are compared; stale quotes are flagged by the freshness rules; and a book with no quote is left out of the comparison rather than counted as zero. *Tests:* `lib/markets/lines.test.ts`, `lib/db/queries.lines.test.ts` (books disagreeing on the line), `lib/markets/line-migration.test.ts`, `lib/ingest/identity.test.ts`. *Live, today:* 0 outcomes with mixed current lines (12-05: 38/118 spread and 60/118 total), 0 snapshots off their market's line, 0 duplicate markets or outcomes, all 14,324 snapshots kept (`npm run test:real`; `scripts/validate-line-identity.sql` fingerprints unchanged since the migration). | None for this row. Missing books are omitted rather than labelled "not offered", which is a possible UI improvement |
| M03.02 | P0 | V | V | Unchanged; the golden-vector tests still pass | None |
| M03.03 | P1 | P | P | Alternate lines are now stored and shown as separate markets with their own history (stages 1–3, same tests) | Fees, availability; `LineHistoryRollup` unused |
| M03.04 | P1 | P | P | Unchanged | Sportsbook settlement rules; pick'em payouts |

### M04: Parlay research and analysis
M04.01 to M04.05: all **Missing**, unchanged.

### M05: AI research assistant

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M05.01 | P1 | M | M | Unchanged | Chat and natural-language research |
| M05.02 | P1 | P | P | Unchanged | Citations across sources |
| M05.03 | P1 | P | P | Unchanged | Record of model accuracy |
| M05.04 | P2 | M | M | Unchanged | Post-event review |

The module gaps changed in two ways:
- **Fixed:** the AI daily quota is now stored in Postgres (`ai_usage_days`) and survives restarts. Concurrent increments are all counted (integration test).
- **Still open:** the explanation log and cache (`lib/ai/explain.ts:30,35`) remain in memory. The live OpenAI path is still unverified, since no key exists here.

### M06: Probability and market intelligence
M06.01 **V**, M06.02 **V**, M06.03 P, M06.04 M: unchanged.

### M07: Injury and lineup intelligence
M07.01 to M07.03: all **Missing**, unchanged.

### M08: Sport-specific analytics
M08.01 to M08.06: all **Missing**, unchanged.

### M09: Live game center

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M09.01 | P0 | P | P | Unchanged. The ESPN watcher ran through the sprint: 12 runs in 15 minutes, observed today | Box scores, full player stat lines |
| M09.02 | P1 | M | M | Unchanged | Play-by-play; tracked bets alongside the live game |
| M09.03 | P0 | P | P | Odds ingestion now has a timeout, retry and 429 handling (stage 4: `lib/providers/the-odds-api/http.ts`, 22 tests; live 0-credit call verified today) | Users see no outage banner: provider outages are visible only in admin |

### M10: Prediction market intelligence

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M10.01 | P2 | P | P | Unchanged | Search and categories; Kalshi on its demo environment |
| M10.02 | P2 | P | P | Unchanged | Resolution-criteria comparison |
| M10.03 | P2 | P | P | Unchanged | Price history, order book, volume, fees |
| M10.04 | P2 | M | M | Unchanged | News and economic calendar |
| M10.05 | P2 | P | P | Positions are now stored in Postgres (`prediction_positions`), settle with history, and survive restarts (integration test plus `test:real` round trip) | Paper-trading journal, AI summaries |

### M11: Bet slip scanner
M11.01 to M11.04: all **Missing**, unchanged.

### M12: Personal performance dashboard

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M12.01 | P0 | P | **V** | **Journal persisted (stage 6).** Bets, stakes, odds, results, pushes, voids and cash-outs are stored in Postgres in real mode. Every correction is kept as a separate settlement row. Every acceptance criterion is now met: settlement reconciles (`lib/calc/settlement` and `lib/tracker/settlement` tests; the integration test checks Postgres results against the in-memory store); deposits can't be mistaken for profit (no deposits are recorded); and user records are isolated (the integration test shows one user can't read or settle another's bet). *Live:* create, list, settle and audit-row checks in `npm run test:real`; data survived a server restart (stage 6). Notes are encrypted at rest. | Spread and total bets don't store their line, so they can't be settled automatically (manual settlement works) |
| M12.02 | P0 | P | P | Persistence gap closed. Win rate is its own labelled metric next to Net P/L and ROI, not presented as profitability (`app/(app)/portfolio/page.tsx`) | **Amount wagered and total losses are not displayed** (stake total is computed only to derive ROI) |
| M12.03 | P1 | P | P | Persistence gap closed | Monthly reports; breakdowns other than by league |
| M12.04 | P1 | P | P | Persistence gap closed; CSV import records `source: csv_import` | Deposits, withdrawals and fees (`ledger_entries` unused); account integrations |

### M13: Historical backtesting and simulation
M13.01 to M13.03: all **Missing**, unchanged.

### M14: Community and social
M14.01, M14.02: both **Missing**, unchanged.

### M15: Responsible gambling and account controls

| ID | Pri | 12-05 | 12-06 | Change and evidence | Gap still open |
|---|---|---|---|---|---|
| M15.01 | P0 | P | P | Unchanged | Age and jurisdiction checked in the browser only; no `ConsentEvent` |
| M15.02 | P0 | P | P | Unchanged. The bankroll limit now persists (it previously failed with mock sign-in on real data) | Spending and loss limits |
| M15.03 | P0 | P | P | Unchanged | Account deletion; full data export |
| M15.04 | P1 | M | M | The non-functional "Pause my account" button was removed, and the copy corrected. The UI no longer promises a control that doesn't exist | Session reminders, cool-off, self-exclusion |

---

## 4. Updated module scorecard

Verified = V ÷ requirements. Weighted counts Partial as 0.5; it is context only, not a verified figure.

| Module | Reqs | V | U | P | M | B | Verified | Weighted | Change |
|---|---|---|---|---|---|---|---|---|---|
| M01 Dashboard | 5 | 0 | 0 | 4 | 1 | 0 | 0% | 40% | none |
| M02 Player props | 4 | 0 | 0 | 0 | 4 | 0 | 0% | 0% | none |
| M03 Odds comparison | 4 | **2** | 0 | **2** | 0 | 0 | **50%** | **75%** | 25% → 50% |
| M04 Parlays | 5 | 0 | 0 | 0 | 5 | 0 | 0% | 0% | none |
| M05 AI assistant | 4 | 0 | 0 | 2 | 2 | 0 | 0% | 25% | none |
| M06 Probability | 4 | 2 | 0 | 1 | 1 | 0 | 50% | 63% | none |
| M07 Injuries/lineups | 3 | 0 | 0 | 0 | 3 | 0 | 0% | 0% | none |
| M08 Sport analytics | 6 | 0 | 0 | 0 | 6 | 0 | 0% | 0% | none |
| M09 Live center | 3 | 0 | 0 | 2 | 1 | 0 | 0% | 33% | none |
| M10 Prediction markets | 5 | 0 | 0 | 4 | 1 | 0 | 0% | 40% | none |
| M11 Slip scanner | 4 | 0 | 0 | 0 | 4 | 0 | 0% | 0% | none |
| M12 Performance | 4 | **1** | 0 | **3** | 0 | 0 | **25%** | **63%** | 0% → 25% |
| M13 Backtesting | 3 | 0 | 0 | 0 | 3 | 0 | 0% | 0% | none |
| M14 Community | 2 | 0 | 0 | 0 | 2 | 0 | 0% | 0% | none |
| M15 Responsible gambling | 4 | 0 | 0 | 3 | 1 | 0 | 0% | 38% | none |
| **Total** | **60** | **5** | **0** | **21** | **34** | **0** | **8%** | **26%** | 5% → 8% |
| **P0 only** | **19** | **4** | **0** | **9** | **6** | **0** | **21%** | **45%** | 11% → 21% |

The four Verified P0 rows are M03.01, M03.02, M06.01 and M12.01.

---

## 5. Security and production readiness (audit §7), updated

| # | Severity | Finding | 12-06 status | Evidence |
|---|---|---|---|---|
| 1 | Critical | Next.js and zod advisories | **Fixed** | Next 15.5.29 and zod 4.6.7; `npm audit --omit=dev`: 0 (stage 7) |
| 2 | High | User data in memory in every mode | **Fixed** | Postgres store in real mode; integration and real-mode tests (stage 6) |
| 3 | High | Odds comparison mixes lines | **Fixed** | M03.01 above (stages 1–3) |
| 4 | High | Demo user is admin and shared by all visitors | **Fixed** | `DEMO_ADMIN_ENABLED` defaults off; unit tests (stage 5). The shared demo account itself remains, so any deployment still needs Clerk or Cloudflare Access |
| 5 | Medium | Rate limiter: in-process, login and signup only, spoofable IP | **Partly fixed** | Limits now cover login, signup, AI explanation and all write APIs, with a per-client and a global ceiling; a trusted-header option exists; a route-coverage test guards it. **Still in-process**, so it isn't shared across servers |
| 6 | Medium | No Odds API timeout or retry | **Fixed** | Stage 4; 22 tests plus a live call |
| 7 | Medium | Age and jurisdiction check browser-only | Open | Not in the sprint (backlog #6) |
| 8 | Medium | No account deletion or full export | Open | Not in the sprint (backlog #6) |
| 9 | Medium | No scheduler, backups or retention | Open | Backups were taken by hand before each data change in the sprint; nothing is scheduled. The nightly odds loop is currently stopped, so odds are stale |
| 10 | Medium | Licensing: ESPN unlicensed; Kalshi on demo | Open | Your decision |
| 11 | Low | `/predictions` not protected | **Fixed** | `middleware.ts`; `route-protection.test.ts` |
| 12 | Low | CSP allows inline scripts | Open | Not revisited after the upgrade |
| 13 | Low | Made-up venue; dead Pause button | **Fixed** | Stage 5 |
| 14 | Info | OpenAI, Clerk, Stripe, Resend and Sentry never run against real accounts | Open | Unchanged. Clerk 6 and Sentry 11.23 are now also unverified on Next 15 |

**New since 2026-12-05:**
- **Fixed:** the e2e suite could silently test the real-mode app and write test rows to the live database. It is now isolated (stage 8); the stray rows were removed after a backup.
- **Open (development tools only, nothing shipped):** 11 advisories in Vitest 2 and ESLint 8. Both fixes are major upgrades.

---

## 6. Prioritized backlog, updated

| # | Pri | Item | Status |
|---|---|---|---|
| 1 | P0 | Spread and total line equivalence | **Done** (stages 1–3) |
| 2 | P0 | Save user data in Postgres | **Done** (stage 6). Left over: bet line for spread and total auto-settlement; ledger entries (#11) |
| 3 | P0 | Security upgrade | **Done** (stage 7). Left over: dev-tool majors (Vitest 5, ESLint 10) |
| 4 | P0 | Ingestion hardening and scheduling | **Half done**: timeout, retry and 429 handling done (stage 4). Scheduling and snapshot retention wait on the hosting decision |
| 5 | P0 | Deployment safety quick wins | **Done** (stage 5); the rate limiter still needs a shared store before running more than one server |
| 6 | P0 | Responsible-gambling basics (consent record, delete and export, pause and cool-off, loss limits) | Not started. **The largest P0 block that needs no outside decision** (age and jurisdiction values need counsel) |
| 7 | P0 | Today's Games and schedule | Not started; needs your decision on games without odds |
| 8 | P0 | Player, stats and injury data foundation | Not started; **needs the provider decision and budget** |
| 9–16 | P1–P2 | Parlays, CLV capture, ledger reporting, Kalshi production, AI chat, calibration, slip scanner, backtesting and community | Not started |

**Sprint definition of done (audit §10), all met:**
- Unit, e2e, typecheck, lint and build all pass.
- The mixed-line SQL check returns 0.
- Restarting the server keeps tracker, alert and watchlist data.
- `npm audit --omit=dev` shows no critical issues (in fact none at all).
- `DECISIONS.md` and `REVERT_LOG.md` are updated for every stage.

---

## 7. Open decisions for you

Carried over from the 2026-12-05 audit (§11), with what the sprint changed:
1. **Player, stats and injury provider and budget.** Unchanged, and still the largest single blocker (M02, M07, M08, most of M05).
2. **Odds API paid tier.** 256 free credits remain. Odds are currently stale because the ingest loop is stopped.
3. **ESPN on a deployed site.** Unchanged.
4. **Hosting.** Now also blocks scheduling (#4) and a shared rate-limit store (#5).
5. **Real authentication for dev.** Less urgent now: mock sign-in maps to a real user row by email, so persistence works without Clerk. Clerk is still needed before any shared deployment.
6. **Pricing.** Elite is $59.99 in code but $49.99 in the document. Unchanged.
7. **Jurisdictions and minimum age.** Counsel; blocks M15.01.
8. **Games without odds** (M01.01). Unchanged.
9. **Kalshi production.** Unchanged.
10. **New:** run the CI pipeline once by pushing. Nothing from the sprint has been pushed, so the new `db-integration` job hasn't run on GitHub yet.

---

## 8. Verified versus assumed

**Verified today or during the sprint stages:**
- every test result in the evidence table above
- the live database checks: line invariants, history fingerprints, snapshot count
- the persistence round trips and the restart check
- the rate-limit 429
- the dependency audit
- a live 0-credit Odds API call
- the ESPN watcher running
- every file reference in sections 3 and 5

**Not verified:**
- the new CI job on GitHub
- OpenAI, Clerk, Stripe, Resend and Sentry against real accounts, now including Clerk and Sentry on Next 15
- mobile layout
- latency
- licensing terms
- the e2e suite against real-mode data, which by design runs on mock fixtures only

The rows marked "unchanged" were not re-scored; their 2026-12-05 evidence stands.
