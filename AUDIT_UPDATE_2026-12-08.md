# EdgeHub: scorecard update after the settlement, ledger and ingestion stages

Update date: 2026-12-08 · Repository at commit `9b9afe9` (branch `main`, pushed) · Builds on `AUDIT_UPDATE_2026-12-07.md` and `AUDIT_UPDATE_2026-12-06.md`, which stay as the record.

Same requirements document (`Betting_Platform_Claude_Audit.md`, kept outside the repository) and the same rule: **Verified** means confirmed by passing tests that exercise the requirement against its acceptance criteria, or by watching it work on live data. Only the rows below changed; every other row stands.

**Evidence run on `9b9afe9`:**

| Check | Result |
|---|---|
| Typecheck, lint, build | Clean |
| Unit (`npm test`) | 440 passed |
| Database integration tests (scratch database built by migrations; run twice to prove reruns are clean) | 33/33 |
| Playwright e2e (mock mode, isolated server) | 69/69 |
| `npm run test:real` (real-mode app, live database) | 89/89; live database unchanged afterwards |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Scheduled ingestion on live data | First real tick 2026-12-09 03:56 UTC: NFL and NBA refreshed for 3 credits each (256 → 250, as planned); 17 new games; 480 new prices |
| CI on GitHub | **Not checked here** (no GitHub CLI on this machine); confirm in the Actions tab |

---

## 1. Summary

| | 2026-12-07 | 2026-12-08 |
|---|---|---|
| Verified requirements, all | 9 of 60 (15%) | 9 of 60 (15%), unchanged |
| Verified requirements, P0 | 8 of 19 (42%) | 8 of 19 (42%), unchanged |
| Security findings, of 14 | 4 open, 1 partly fixed, 9 fixed | **3 open, 2 partly fixed, 9 fixed** |
| Launch-blocking security findings open | 1 (#9), plus #10 licensing | **#9 partly fixed** (scheduler done; backups and retention still wait on hosting), plus #10 licensing |

**No row changed status.** The work since 12-07 closed gaps inside rows and backlog items, not whole rows:
- **M12.04** gained deposits, withdrawals and fees, but its other gap, sportsbook account integrations, remains, so it stays Partial. (The deposits-stage report called it Verified for sportsbook betting; that overstated it, and this scorecard corrects it.)
- **M10.05** gained ledger entries for positions; its gaps (paper-trading journal, AI summaries) are unchanged.
- **M09.03**, the next P0 to move, needs the user-facing outage banner (the next stage).

---

## 2. What changed

| Work | Commit | What |
|---|---|---|
| Spread and total settlement | `0ac1b28` | Bets record the line; spreads and totals settle themselves (backlog #2 leftover) |
| Bet ledger | `5921932` | Immutable stake, settlement, cash-out and correction entries that reconcile with every bet (backlog #11) |
| Deposits, withdrawals and fees | `232acb5` | Recorded on Portfolio, kept apart from results, reversed rather than edited (M12.04 gap) |
| Prediction positions in the ledger | `a148180` | Positions write the same entries; one owner per ledger row, enforced by the database |
| CLV capture | `15dda8c` | Closing price from our own snapshots, only when fair; otherwise unavailable with a reason (backlog item, P1) |
| Scheduled ingestion | `9d13aad` | Every 5 minutes on a free-plan credit budget; tracked bets first (security #9, partly) |
| Scheduled settlement | `9b9afe9` | Finished games settle without a Tracker visit; fixes a double-settlement race between processes |

---

## 3. Changed rows

| ID | Pri | 12-07 | 12-08 | Evidence | Gap still open |
|---|---|---|---|---|---|
| M09.03 | P0 | P | P | Odds and results now arrive on a schedule (`npm run ingest:schedule`); each run's cost is recorded; the circuit breaker gates every call (integration test with a stub provider; first live tick verified) | **Users see no outage banner** (next stage); the scheduler runs only while this machine runs it |
| M12.04 | P1 | P | P | Deposits, withdrawals and fees in the ledger, never counted as profit (unit, integration including a reversal race, e2e, `test:real`); the ledger reconciles with every bet and position (`npm run ledger -- check`) | Sportsbook account integrations |
| M10.05 | P2 | P | P | Positions write ledger entries that reconcile (unit with 150 random status changes, integration, `test:real`) | Paper-trading journal, AI summaries |
| M15.02 | P0 | V | V | Unchanged status. **Correction to the 12-07 gap:** the ESPN watcher never settles bets (bets are settled only by the Tracker, the tracker API and now the scheduler; checked in the code), so that gap never occurred. The one background process that does settle, the scheduler, records limit events as a Tracker visit does (integration test) | None for this row |

---

## 4. Module scorecard

Unchanged from 12-07: 9 of 60 Verified (15%), 8 of 19 P0 (42%). The eight Verified P0 rows are M03.01, M03.02, M06.01, M12.01, M12.02, M15.01, M15.02 and M15.03.

---

## 5. Security and production readiness (audit §7), changed rows

| # | Severity | Finding | 12-08 status | Evidence |
|---|---|---|---|---|
| 9 | Medium | No scheduler, backups or retention | **Partly fixed** | Scheduler: `npm run ingest:schedule`, budgeted, tested, running on this machine since 2026-12-09 03:56 UTC. **Still open:** scheduled backups (every stage still takes one by hand) and data retention; both wait on hosting |

Still open: #5 (rate limiter in-process; partly fixed), #10 (licensing; your call), #12 (CSP allows inline scripts), #14 (third-party services never run against real accounts).

**Fixed along the way, not an audit finding:** settling a bet didn't lock it, so two processes could settle the same bet and credit the ledger twice. It became reachable once the scheduler settled bets. Fixed in `9b9afe9`; the race test fails without the lock.

---

## 6. Prioritized backlog, changed rows

| # | Pri | Item | Status |
|---|---|---|---|
| 2 | P0 | Save user data in Postgres | **Done**, including the bet line for spread and total settlement |
| 9–16 | P1–P2 | Parlays, CLV capture, ledger reporting, Kalshi production, AI chat, calibration, slip scanner, backtesting and community | **CLV capture done; ledger done** (entries, cash movements, positions; reporting views not started). The rest not started |
| 11 | P1 | Ledger entries | **Done** |
| — | P0 | Scheduled ingestion | **Done** on the free plan (founder decision 2026-12-08: 500 credits a month, tracked bets first) |

**Recommended next:** the user-facing outage and staleness banner (M09.03, P0), the only open P0 gap that needs no provider, hosting or legal decision.

**Decisions still yours:** player and stats data provider (M01.02, M01.03, M02); hosting, which unblocks backups and retention (#9) and an always-on scheduler; licensing (#10) and the Kalshi/Polymarket wiring (counsel); the Odds API plan (free for now).
