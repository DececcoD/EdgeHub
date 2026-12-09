# EdgeHub: scorecard update after backlog #6 (responsible gambling)

Update date: 2026-12-07 · Repository at commit `eade29e` (branch `main`, pushed) · Builds on `AUDIT_UPDATE_2026-12-06.md`, which stays as the record of the sprint. · **Superseded in part by `AUDIT_UPDATE_2026-12-08.md`** (settlement, ledger and ingestion stages; security finding #9).

Same requirements document (`Betting_Platform_Claude_Audit.md`) and same rule: **Verified** means confirmed by passing tests that exercise the requirement against its acceptance criteria, or by watching it work on live data. Only the rows below changed; every other row in the 12-06 matrix stands.

**Evidence run on `eade29e`:**

| Check | Result |
|---|---|
| Typecheck, lint, build | Clean |
| Unit (`npm test`) | 379 passed |
| Database integration tests (scratch database built by migrations) | 20/20 |
| Playwright e2e (mock mode, isolated server) | 65/65 |
| `npm run test:real` (real-mode app, live database) | 82/82; live database unchanged afterwards |
| `npm audit --omit=dev` | 0 vulnerabilities |
| CI on GitHub for `eade29e` | **Not checked here** (no GitHub CLI); confirm in the Actions tab |

---

## 1. Summary

| | 2026-12-06 | 2026-12-07 |
|---|---|---|
| Verified requirements, all | 5 of 60 (8%) | **9 of 60 (15%)** |
| Verified requirements, P0 | 4 of 19 (21%) | **8 of 19 (42%)** |
| Weighted (Partial = half; context only) | 26% overall, 45% P0 | 30% overall, 55% P0 |
| Security findings, of 14 | 6 open, 1 partly fixed, 7 fixed | **4 open, 1 partly fixed, 9 fixed** |
| Launch-blocking security findings open | 3 (#7, #8, #9), plus #10 | **1** (#9 scheduler and backups), plus #10 licensing, still your call |

**Newly Verified:** M12.02, M15.01, M15.02, M15.03. **Missing to Partial:** M15.04.

---

## 2. What changed

| Stage | Commit | What |
|---|---|---|
| A | `d74fcc3` | Age and state confirmation recorded on the server (`consent_events`) and enforced on every signed-in page and API |
| B | `3ef4b15` | Free full data export; self-service account deletion |
| C | `e78afe5` | Weekly and monthly spending and loss limits (warn and record, never block); wagered, won and lost shown on Portfolio |
| D | `eade29e` | Cool-off, self-exclusion (kept after deletion as a keyed email hash), session reminders |

---

## 3. Changed rows

| ID | Pri | 12-06 | 12-07 | Evidence | Gap still open |
|---|---|---|---|---|---|
| M12.02 | P0 | P | **V** | Net P/L, ROI and win rate were already shown; **amount wagered and losses are now shown** too, for 7 days, 30 days and all time (`app/(app)/portfolio/page.tsx`, `resultTotals` in `lib/rg/limits.ts`). Acceptance: totals reconcile (unit tests on `resultTotals`; e2e checks the Portfolio figure against the logged stake); no deposits are recorded, so none can count as profit; win rate is its own labelled metric; records are isolated (integration tests). | None for this row |
| M15.01 | P0 | P | **V** | Confirmation of age and state, with policy versions, is stored server-side; every `/api/v1` handler and signed-in page checks it. A coverage test fails if a new route skips the check. Tests: unit, integration, e2e, and `test:real`. In the tests, a state outside the configured list is refused, and raising the minimum age sends users back to confirm it (age is attested by the user, not checked against a document). | **Values, not mechanism:** the minimum age and the allowed-state list are empty by default until counsel gives them (`ELIGIBILITY_MIN_AGE`, `ELIGIBILITY_ALLOWED_JURISDICTIONS`) |
| M15.02 | P0 | P | **V** | Spending and loss limits on every plan (e2e on a free account); losses shown (M12.02); the NCPG helpline wherever a limit appears. Acceptance: not paywalled; the wording states EdgeHub can't stop bets at a sportsbook and points to the sportsbook's own limits. Tests: unit, integration, e2e, and `test:real`. | Limit events aren't recorded at the moment the background ESPN watcher settles a bet (the warning still shows on the next page view) |
| M15.03 | P0 | P | **V** | Full JSON export and account deletion on every plan, also reachable from the eligibility gate; a coverage test fails if a user-owned table is missing from either. Notification controls already existed (per-alert pause, quiet hours, channel). Tests: unit, integration, e2e, and `test:real`. | No account-wide "email off" switch; email is chosen per alert |
| M15.04 | P1 | M | **P** | Cool-off (24h/7d/30d), self-exclusion (6m/1y/permanent), neither shortenable; a self-exclusion survives account deletion; session reminder. Acceptance: not paywalled; alerts held during a break; no promotional messaging exists, so none can reach an excluded user. Tests: unit, integration, e2e, and `test:real`. | **Paper-only mode** is not built |

---

## 4. Updated module scorecard (changed rows only)

| Module | Reqs | V | U | P | M | B | Verified | Weighted | Change |
|---|---|---|---|---|---|---|---|---|---|
| M12 Performance | 4 | **2** | 0 | **2** | 0 | 0 | **50%** | **75%** | 25% → 50% |
| M15 Responsible gambling | 4 | **3** | 0 | **1** | **0** | 0 | **75%** | **88%** | 0% → 75% |
| **Total** | **60** | **9** | **0** | **18** | **33** | **0** | **15%** | **30%** | 8% → 15% |
| **P0 only** | **19** | **8** | **0** | **5** | **6** | **0** | **42%** | **55%** | 21% → 42% |

The eight Verified P0 rows are M03.01, M03.02, M06.01, M12.01, M12.02, M15.01, M15.02 and M15.03.

---

## 5. Security and production readiness (audit §7), changed rows

| # | Severity | Finding | 12-07 status | Evidence |
|---|---|---|---|---|
| 7 | Medium | Age and jurisdiction check browser-only | **Fixed** | Stage A, above |
| 8 | Medium | No account deletion or full export | **Fixed** | Stage B, above |

Still open: #5 (rate limiter in-process; partly fixed), #9 (no scheduler, backups or retention; waits on hosting), #10 (licensing; your call), #12 (CSP allows inline scripts), #14 (third-party services never run against real accounts).

**New production setting:** `EXCLUSION_HASH_KEY` must be set (and kept in a secrets manager) before real data mode goes live; without it, deleting a self-excluded account is refused.

---

## 6. Prioritized backlog, changed rows

| # | Pri | Item | Status |
|---|---|---|---|
| 2 | P0 | Save user data in Postgres | Done. Left over: **the bet line for spread and total auto-settlement (next, started 2026-12-07)**; ledger entries (#11) |
| 6 | P0 | Responsible-gambling basics | **Done** (stages A–D). Left over: paper-only mode (M15.04, P1) |

The open decisions in §7 of the 12-06 update are unchanged, except that item 10 (push to run CI) is done: everything is pushed, and the CI result for `eade29e` still needs a look.
