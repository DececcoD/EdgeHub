# Revert log - ESPN live scores integration

A record of what the `sports_ingest.py` integration changed and how to undo it. The procedures below were tested on 2026-12-05 (see "Verified" under each). Add an entry to the change log at the bottom whenever this integration changes.

## Restore point

**Git tag `pre-espn-script` = commit `de382e4`**, the last commit before any of this work.

## What changed (2026-12-05), in order

(The three commits named in the change log below, plus `405b269`, added later the same day.)

| Commit | What it does | Keep if reverting ESPN? |
|---|---|---|
| `0275ad2` | Expand team catalog to full rosters (124 teams), fix 4 wrong team names, add 3 cross-provider name aliases. Not ESPN-specific: real odds ingestion went from 2/46 to 46/46 games resolved. | **Yes**, keep it |
| `38fcfa0` | ESPN ingestion: `lib/providers/espn/`, `lib/ingest/live-games-pipeline.ts`, `npm run ingest:live`, the `LiveGameState` table (migration `20261205055950_add_live_game_states`), and an `espn` provider row in the seed. | Revert |
| `1e552d8` | Shows ESPN scores to users (Markets, Opportunities, Dashboard, Analyzer), the `SHOW_LIVE_SCORES` kill switch, and ESPN venue names. | Revert |
| `405b269` | Pre-game "Scheduled · venue" display, season leaders, 60-second auto-refresh during live games, and the Dashboard's "Upcoming starts" panel built from all markets. Builds on `1e552d8`, so it must be reverted together with it, newest first. | Revert |

## Options, from lightest to heaviest

### 1. Hide it right away, without a code change (kill switch)

Set `SHOW_LIVE_SCORES=false` in the deployed environment and restart the app. All ESPN scores, the attribution text and ESPN venue names disappear from every page and API response. Ingestion can keep running in the background, or you can stop `npm run ingest:live`.

*Verified:* in real mode with this flag set, the Markets and Analyzer pages showed no scores, no "Live scores: ESPN" text, and the placeholder venue.

### 2. Remove the user-facing display, keep ingestion internal

```sh
git revert --no-commit 405b269 1e552d8
git commit -m "Revert ESPN live scores display"
```

No database change is needed. `LiveGameState` keeps filling, but nothing reads it for users.

### 3. Remove the ESPN integration entirely (keeps the full team rosters)

```sh
git revert --no-commit 405b269 1e552d8 38fcfa0
git commit -m "Revert ESPN live scores integration"
npx prisma generate
```

Then clean up the database, on each environment where the migration ran. Back up first.

```sql
BEGIN;
DROP TABLE IF EXISTS "live_game_states";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261205055950_add_live_game_states';
DELETE FROM "source_entities"    WHERE "providerId" IN (SELECT id FROM "providers" WHERE key = 'espn');
DELETE FROM "provider_mappings"  WHERE "providerId" IN (SELECT id FROM "providers" WHERE key = 'espn');
DELETE FROM "mapping_exceptions" WHERE "providerId" IN (SELECT id FROM "providers" WHERE key = 'espn');
DELETE FROM "ingestion_runs"     WHERE "providerId" IN (SELECT id FROM "providers" WHERE key = 'espn');
DELETE FROM "provider_health"    WHERE "providerId" IN (SELECT id FROM "providers" WHERE key = 'espn');
DELETE FROM "providers"          WHERE key = 'espn';
COMMIT;
```

Also remove any scheduled `npm run ingest:live` job, and remove `SHOW_LIVE_SCORES` from the environment.

*Verified:* the revert applies with no conflicts. In the reverted state `tsc` is clean, 197/197 tests pass, and the catalog expansion stays intact. The SQL ran cleanly inside a transaction that was then rolled back, against the local database. Afterwards, `prisma migrate status` should report the schema as up to date.

### 4. Go back to exactly before the script (also drops the full team rosters)

Not recommended: this brings back the 6-8-team catalog, which leaves real-mode ingestion mostly unmatched. If you need it anyway, do step 3, then:

```sh
git revert 0275ad2
```

Re-running `npm run db:seed` won't delete the 124 team rows already in the database. Teams referenced by events can't simply be deleted, so they would stay as unused rows.

To inspect the old code without changing `main`, use `git checkout pre-espn-script`, which is read-only browsing in detached HEAD.

## Change log

- **2026-12-05**: Integration added in the three commits above. Item 9 is recorded as a founder decision to show ESPN data to users; it is not a licensing clearance.
- **2026-12-05, later**: Pre-game "Scheduled · venue" display, season leaders on the game card, a 60-second auto-refresh while a game is live, and the Dashboard's "Upcoming starts" panel now built from all markets. All of this is display-layer code, so it's covered by option 1 (kill switch) and option 2 (reverting the display commit plus this one, newest first).

---

# Revert log - market line identity (audit M03.01, 2026-12-05)

Separate from the ESPN integration above. This change gives every spread/total line its own market and regroups historical odds into those markets (DECISIONS.md, "Engineering decision: market line identity").

## Restore points

- **Git tag `pre-line-equivalence` = commit `6764a58`**, the code before this change. The change itself was not committed when this entry was written; add its commit hash here once it is.
- **Database backups** in `C:\Users\decec\Desktop\EdgeHub-backups\` (outside the repo, pg_dump custom format):
  - `edgehub-pre-line-equivalence-20261205-2315.dump`: SHA-256 `92b78a48…6a37`, taken before any work started; test-restored with identical row counts.
  - `edgehub-pre-line-migration-apply-20261205-2320.dump`: SHA-256 `c831fbe4…2816`, taken immediately before the migration ran on the live database. **Use this one for a full restore.**
- **Audit file** `line-migration-audit-20261205.json` (same folder): every moved snapshot with its old and new market and outcome IDs.

## What changed

| Area | Change |
|---|---|
| Code | New `scripts/validate-line-identity.sql`, `lib/markets/lines.ts`, `lib/markets/outcome-views.ts`, `lib/markets/line-migration.ts`, `scripts/migrate-line-markets.ts` (`npm run db:migrate-lines`); edits to `lib/ingest/identity.ts`, `lib/ingest/pipeline.ts`, `lib/db/queries.ts`, `lib/mock/store.ts`, `lib/types.ts` (`MarketView.line`); tests |
| Schema | **None.** No Prisma migration; `markets.lineKey` already existed |
| Data (live DB, 2026-12-05 23:17 ET) | 276 line markets and 552 outcomes created. 9,252 spread/total `odds_snapshots` re-pointed (contents untouched). `current_odds` rebuilt: 624 old pointers removed, 1,078 created. 118 old markets renamed `lineKey='legacy-mixed-lines'`, `status='suspended'`. Nothing in `opportunity_snapshots` or `consensus_snapshots` changed |

## Rollback options

### A. Undo the data and keep any odds ingested since (tested)

Revert the code first. Old code would mis-read line markets, so never run old code on migrated data.

```sh
git revert --no-commit <line-equivalence commit>   # or: git checkout pre-line-equivalence -- <changed files>
npm run db:migrate-lines -- --rollback --delete-derived   # run BEFORE reverting scripts/ and lib/markets/, or from a checkout that still has them
```

`--rollback` moves every spread/total snapshot back into the event's single market (including snapshots ingested after the migration), rebuilds `current_odds` there, removes the now-empty line markets, and restores the legacy markets to `lineKey='current'`, `status='open'`. `--delete-derived` removes `opportunity_snapshots`/`consensus_snapshots` created for line markets after the migration. Those are recomputed on every ingestion run; without the flag, the line markets they reference are kept and suspended instead of deleted.

*Verified (scratch copy `edgehub_linecheck`):* migrate, then roll back. All 10 validation checks were byte-for-byte identical to the pre-migration output, including the snapshot content fingerprint and the current-odds pointers.

### B. Full database restore (exact, but loses everything written after 23:16 ET on 2026-12-05)

```sh
docker cp "C:/Users/decec/Desktop/EdgeHub-backups/edgehub-pre-line-migration-apply-20261205-2320.dump" edgehub-db-1:/tmp/restore.dump
docker exec edgehub-db-1 pg_restore -U edgehub -d edgehub --clean --if-exists --no-owner /tmp/restore.dump
```

Stop the app and all ingestion first. Revert the code as in option A.

### Validation after either option

Run `docker exec -i edgehub-db-1 psql -U edgehub -d edgehub < scripts/validate-line-identity.sql` (read-only): the audit's mixed-line query, a line check on each snapshot, duplicate checks, a history fingerprint and a current-odds consistency check. After a rollback, the mixed-line counts return to their pre-fix values, which confirms the old behaviour is back.

## Change log

- **2026-12-05**: line identity added and history migrated.
- **2026-12-06**: committed as `b531590` with founder approval (not pushed).

---

# Revert log - Odds API timeout, retry and 429 handling (sprint stage 4, 2026-12-06)

Code only: no database, schema or data change, and no new configuration.

## Restore point

Git tag `pre-odds-api-hardening` = `b531590` (the commit before this change).

## What changed

| File | Change |
|---|---|
| `lib/providers/the-odds-api/http.ts` (new) | `requestJson()`: 20 s timeout per attempt, up to 3 attempts, backoff on timeouts, network errors, 5xx and 429; never retries other 4xx or `OUT_OF_USAGE_CREDITS` / key errors; redacts the API key |
| `lib/providers/the-odds-api/client.ts` | `fetchOdds`, `fetchScores` and `fetchSports` call `requestJson()` instead of bare `fetch()`; `fetchOdds` also returns `attempts` |
| `lib/providers/the-odds-api/types.ts` | `OddsApiError` gains `kind`, `errorCode`, `retryAfterSeconds` and `attempts` (constructor stays backward compatible) |
| `lib/providers/the-odds-api/http.test.ts` (new), `client.test.ts` | Tests |

## Rollback

```sh
git revert --no-commit <stage-4 commit>
# or, without a commit:
git checkout pre-odds-api-hardening -- lib/providers/the-odds-api/client.ts lib/providers/the-odds-api/types.ts lib/providers/the-odds-api/client.test.ts
rm lib/providers/the-odds-api/http.ts lib/providers/the-odds-api/http.test.ts
```

Nothing else needs undoing: the web app doesn't import this client (only `npm run ingest` / `ingest:results` do), so no rebuild or restart is needed, and there is no data to restore.

**Tuning without a revert:** the limits are `DEFAULT_RETRY_POLICY` in `http.ts`. Setting `maxAttempts: 1` turns retries off while keeping the timeout.

## Change log

- **2026-12-06**: added; committed with founder approval (not pushed).

---

# Revert log - deployment safety quick wins (sprint stage 5, 2026-12-06)

Code and configuration only: no database change.

## Restore point

Git tag `pre-deployment-safety` = `5ac5e62` (the commit before this change).

## What changed

| Area | Files |
|---|---|
| Demo-admin opt-in (`DEMO_ADMIN_ENABLED`) | `lib/auth/user-store.ts` (+ test), `playwright.config.ts`, `e2e/admin.spec.ts` (comment), `.env.example`, `README.md`; local `.env` gained `DEMO_ADMIN_ENABLED="true"` (not in git) |
| Rate limiting | `lib/security/rate-limit.ts` (+ test); `app/api/auth/{login,signup}/route.ts`; every write route under `app/api/v1` (2-line `enforceRateLimit` guard at the top of each handler; parameterless handlers gained `request: Request`) |
| `/predictions` protected | `middleware.ts`, `lib/security/route-protection.test.ts` (new) |
| No invented venue | `lib/types.ts` (`venue: string \| null`), `lib/db/queries.ts` (+ test in `queries.lines.test.ts`), `components/ui/live-game.tsx`, `app/(app)/analyzer/[outcomeId]/page.tsx` |
| Dead Pause button, corrected copy | `app/(app)/account/page.tsx`, `app/(public)/responsible-use/page.tsx` |

## Rollback

All at once:

```sh
git revert --no-commit <stage-5 commit>
npm run build   # then restart `npm run start`
```

The local `.env` line can stay: it is ignored by the old code.

Partial rollbacks without a revert:
- **Demo account admin regardless of setting:** set `DEMO_ADMIN_ENABLED="true"` wherever needed. The code doesn't need to change.
- **Rate limits too tight:** raise the numbers in `RATE_LIMITS` in `lib/security/rate-limit.ts`.
- **Wrong client IP behind a proxy:** set or clear `TRUSTED_CLIENT_IP_HEADER`. With it empty, behaviour is as before, plus the route-wide ceiling.

## Change log

- **2026-12-06**: added; committed with founder approval (not pushed).

---

# Revert log - user activity persisted in Postgres (sprint stage 6, 2026-12-06)

## Restore points

- Git tag `pre-user-activity-persistence` = `ee57f02` (the commit before this change).
- Database backup taken before the migration: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-user-activity-20261206-0133.dump` (SHA-256 `1e6e6471...c99d2e5`).

## What changed

| Area | Files |
|---|---|
| Migration (additive) | `prisma/schema.prisma`, `prisma/migrations/20261206070000_user_activity_persistence/migration.sql` |
| Postgres store | `lib/db/user-activity.ts` (new), integration test `lib/db/user-activity.integration.test.ts` (new) |
| Seam | `lib/user-activity.ts` (new) and its test; `lib/data-source.ts` (bankroll moved to the seam) |
| Note encryption | `lib/security/notes-crypto.ts` (new) and its test; `NOTES_ENCRYPTION_KEY` in `.env.example`; the local `.env` gained a generated key (not in git) |
| Callers | 7 pages and 11 API routes under `app/`; `lib/alerts/evaluate.ts`; `lib/tracker/auto-settle.ts` |
| In-memory store | `lib/mock/user-data.ts` (history note and bet source; behaviour unchanged) |
| Rollback SQL | `scripts/rollback-user-activity-persistence.sql` (new) |
| Docs | `README.md`, `lib/types.ts` comment, `scripts/ingest.ts` comment |

## Rollback options

### A. Revert the code, keep the data (recommended)

```sh
git revert --no-commit <stage-6 commit>
npx prisma generate && npm run build   # then restart `npm run start`
```

The migration only added tables and columns, and the old code ignores them, so this is safe. Anything users saved stays in the database for a later re-apply. User activity goes back to memory (lost on restart), as before.

### B. Switch to memory without a code change

Set `USE_MOCK_DATA="true"`. That switches market data to mock too, so it only suits a demo.

### C. Also return the schema to exactly what it was

After option A:

```sh
# back up first - this deletes everything saved in the new tables/columns
docker exec edgehub-db-1 pg_dump -U edgehub -d edgehub -Fc -f /tmp/before-rollback.dump
# refuses unless confirmed when user rows exist:
(echo "SET edgehub.confirm_drop_user_activity = 'yes';"; cat scripts/rollback-user-activity-persistence.sql) | docker exec -i edgehub-db-1 psql -U edgehub -d edgehub -v ON_ERROR_STOP=1
```

*Verified on the scratch copy:* the script refused while 9 user rows existed. With confirmation, the resulting schema was byte-identical to the pre-migration dump, and odds history was untouched (14,324 snapshots).

### D. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written after 01:33 ET on 2026-12-06, including odds and live scores, so prefer A or C.

## Change log

- **2026-12-06**: migration applied to the local database at about 01:45 ET; code committed with founder approval (not pushed).

---

# Revert log - dependency security upgrade (sprint stage 7, 2026-12-06)

No database change.

## Restore point

Git tag `pre-dependency-security` = `923d4b5` (the commit before this change).

## What changed

| Area | Files |
|---|---|
| Versions | `package.json`, `package-lock.json`: next 15.5.29, eslint-config-next 15.5.29, zod 4.6.7, @sentry/nextjs 11.23.0, postcss 8.5.34 + `overrides.next.postcss`; non-breaking `npm audit fix` updates to development tools |
| Async request APIs (Next 15) | `lib/auth/session.ts`; `app/(app)/{alerts,markets,opportunities}/page.tsx`; `app/(app)/analyzer/[outcomeId]/page.tsx`; `app/api/v1/{alerts/[alertId],outcomes/[outcomeId]/explain,predictions/positions/[positionId],tracker/[betId]}/route.ts` |
| Config | `next.config.mjs` (instrumentation flag removed, `typedRoutes` top-level) |
| zod 4 | `lib/api/error.ts` (`z.flattenError`) |
| Docs | `README.md`, `DEPLOYMENT.md`, `DECISIONS.md` |

## Rollback

```sh
git revert --no-commit <stage-7 commit>
npm ci            # reinstalls exactly the old lockfile (stop the app and the ESPN watcher first: postinstall regenerates Prisma)
npm run build     # then restart `npm run start`
```

This reinstates the advisories listed in DECISIONS.md, including the critical remote-code-execution issue on Windows-hosted servers. Treat it as temporary.

## Change log

- **2026-12-06**: upgraded; committed with founder approval (not pushed).

---

# Revert log - regression testing (sprint stage 8, 2026-12-06)

No application code or schema change. Restore point: tag `pre-regression-testing` = `a12abd8`.

| Change | Files | To undo |
|---|---|---|
| Browser suite isolated (port 3100, own server, mock mode) | `playwright.config.ts`, `README.md` | revert the file; the old behaviour can test whatever runs on port 3000 |
| CI Postgres integration job | `.github/workflows/ci.yml` | revert the file |
| Real-mode regression script | `scripts/regression-real.ts`, `package.json` (`test:real`) | delete the script and the npm script |
| Test doc note | `lib/db/user-activity.integration.test.ts` | revert the file |

**Data.** Test rows written by mistake by the browser suite (see DECISIONS.md) were deleted from the live database:
- 2 bets with their 2 settlements, 2 prediction positions and 2 alerts, all labelled "E2E Test …"
- 4 `e2e-*@edgehub.app` users and their profiles

Backup taken just before: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-e2e-cleanup-20261206.dump`. To restore those rows, `pg_restore` it into a scratch database and copy them across. A full restore would also roll back any odds and live-score data written since.

## Change log

- **2026-12-06**: done; committed with founder approval (not pushed).


---

# Revert log - responsible gambling stage A: server-side consent and eligibility (2026-12-06)

Backlog #6, audit M15.01 and §7 #7.

## Restore point

- Git tag `pre-consent-gate` = `dfb087e` (the commit before this change).
- Database backup taken before the migration: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-consent-gate-20261206.dump` (sha256 starts `c10cb082`, 52 tables).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261207000000_consent_eligibility_fields` adds 3 nullable columns to `consent_events` (`policyVersion`, `jurisdiction`, `minAgeAttested`) and an index on (`userId`, `kind`) |
| Rules and storage | `lib/compliance/{eligibility,consent,consent-types}.ts`, `lib/db/consent.ts`, `lib/mock/consent.ts` |
| API | new `app/api/v1/account/consent/route.ts`; a `requireEligibility` guard in every other `app/api/v1` handler except `account/billing-portal` and `tracker/export`; `lib/api/schemas.ts` |
| Pages | `app/(app)/layout.tsx` (redirect to the gate), new `app/(gate)/eligibility/page.tsx`, `app/(public)/signup/page.tsx`; `terms` and `privacy` pages read their version from code; the privacy page lists the new data |
| Sign-up | `components/onboarding/{eligibility-form,eligibility-gate,signup-flow,signup-flow-mock,signup-flow-clerk}.tsx` |
| Middleware | `middleware.ts`: `/eligibility` added to the protected routes |
| Tests | `lib/compliance/*.test.ts`, `lib/db/consent.integration.test.ts`, `e2e/eligibility.spec.ts`, `e2e/{auth,admin}.spec.ts`, `e2e/helpers.ts`, `scripts/regression-real.ts`, `.github/workflows/ci.yml` |
| Docs | `.env.example`, `DECISIONS.md`, this file |

## Rollback options

### A. Turn the gate off, keep the records (code only)

`git revert --no-commit <stage A commit>`, rebuild and restart. The three new columns stay in the database; the old code ignores them. Nothing is lost.

### B. Also remove the columns

Only after A, and only if the consent records are no longer needed (they are the evidence that users confirmed eligibility, so check with counsel first):

```sql
DROP INDEX IF EXISTS "consent_events_userId_kind_idx";
ALTER TABLE "consent_events" DROP COLUMN "policyVersion", DROP COLUMN "jurisdiction", DROP COLUMN "minAgeAttested";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207000000_consent_eligibility_fields';
```

Rows of kind `age_jurisdiction`, `terms` and `privacy` would then remain without their version or jurisdiction.

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, including odds, live scores and user activity, so prefer A.

## Change log

- **2026-12-06**: migration applied to the local database (no existing row changed: 14,324 snapshots, 0 consent rows before and after); committed with founder approval (not pushed).

---

# Revert log - responsible gambling stage B: data export and account deletion (2026-12-06)

Backlog #6, audit M15.03 and §7 #8. **No schema change.**

## Restore point

- Git tag `pre-account-data-controls` = `d74fcc3` (stage A, the commit before this change).
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-account-data-controls-20261206.dump` (sha256 starts `72a531ec`).

## What changed

| Area | Files |
|---|---|
| Export and deletion | new `lib/account/account.ts`, `lib/db/account.ts`; `lib/mock/user-data.ts`, `lib/mock/consent.ts`, `lib/auth/user-store.ts`, `lib/user-activity.ts` (one function each) |
| API | new `app/api/v1/account/route.ts` (DELETE) and `app/api/v1/account/export/route.ts`; `lib/api/schemas.ts`; `app/api/webhooks/clerk/route.ts` (`user.deleted`) |
| UI | new `components/account/data-controls.tsx`, shown in `app/(app)/account/page.tsx` and `app/(gate)/eligibility/page.tsx`; copy in `privacy` and `responsible-use` |
| Tests | `lib/account/*.test.ts`, `lib/db/account.integration.test.ts`, `e2e/account-data.spec.ts`, `lib/compliance/eligibility-coverage.test.ts` (two new exemptions), `scripts/regression-real.ts`, `.github/workflows/ci.yml` |

## Rollback

`git revert --no-commit <stage B commit>`, rebuild and restart. No database step is needed.

Accounts deleted before the rollback cannot be brought back by reverting code. They are gone by design, at the user's request. Only a restore from a backup taken before the deletion would return them, which should not be done without the person's agreement.

## Change log

- **2026-12-06**: implemented and verified; no data changed (`test:real` deletes only its own throwaway account and its audit row); committed with founder approval (not pushed).

---

# Revert log - responsible gambling stage C: spending and loss limits (2026-12-07)

Backlog #6, audit M15.02 and M12.02.

## Restore point

- Git tag `pre-rg-limits` = `3ef4b15` (stage B, the commit before this change).
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-rg-limits-20261207.dump` (sha256 starts `f478d626`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261207010000_rg_limits` creates `rg_limits` and `rg_limit_events` (new tables only; no existing table altered) |
| Rules and storage | new `lib/rg/{limits,service,types}.ts`, `lib/db/rg-limits.ts`, `lib/mock/rg-limits.ts`; `lib/db/account.ts` and `lib/account/account.ts` (export and delete the new tables) |
| API | new `app/api/v1/account/limits/route.ts`; `limitWarnings` added to the tracker, import, auto-settle, settle and prediction-position routes; `lib/api/schemas.ts` |
| UI and copy | new `components/rg/{limits-form,limit-banner}.tsx`; Account, tracker, portfolio and dashboard pages; Responsible use page |
| Tests | `lib/rg/*.test.ts`, `lib/db/rg-limits.integration.test.ts`, `lib/db/account.integration.test.ts`, `e2e/limits.spec.ts`, `scripts/regression-real.ts`, `.github/workflows/ci.yml` |
| Docs | `DECISIONS.md`, this file |

## Rollback options

### A. Code only

`git revert --no-commit <stage C commit>`, rebuild and restart. The two tables stay; the old code ignores them, and users' limits are kept for a later re-apply. Note that the stage B export and deletion would then no longer include these tables, so if limits exist, also do B.

### B. Also drop the tables

After A, and after exporting any rows you need to keep:

```sql
DROP TABLE "rg_limit_events";
DROP TABLE "rg_limits";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207010000_rg_limits';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A or B.

## Change log

- **2026-12-07**: migration applied to the local database (new tables only; 1 user, 14,324 snapshots before and after); committed with founder approval (not pushed).

---

# Revert log - responsible gambling stage D: cool-off, self-exclusion, session reminders (2026-12-07)

Backlog #6, audit M15.04.

## Restore point

- Git tag `pre-rg-breaks` = `e78afe5` (stage C, the commit before this change).
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-rg-breaks-20261207.dump` (sha256 starts `14d096076b63601b`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261207020000_rg_breaks` creates `rg_breaks` and `rg_excluded_emails` (new tables only; no existing table altered) |
| Rules and storage | new `lib/rg/{breaks,break-service,break-guards}.ts`, `lib/db/rg-breaks.ts`, `lib/mock/rg-breaks.ts`; `lib/db/account.ts`, `lib/account/account.ts` (export, delete, keep hash); `lib/alerts/evaluate.ts` (hold alerts); `app/api/webhooks/clerk/route.ts` (keep hash) |
| API | new `app/api/v1/account/break/route.ts`; break guard in opportunities, explain, stream, alerts POST, watchlist POST, checkout; `lib/api/schemas.ts` |
| UI and copy | new `app/(app)/break/page.tsx`, `components/rg/{break-controls,session-reminder}.tsx`; guard in 7 app pages; app layout (reminder); Account page; Responsible use page; `middleware.ts` (`/break` protected) |
| Config | `EXCLUSION_HASH_KEY` in `.env.example`; the local `.env` gained a generated key (not in git) |
| Tests | `lib/rg/{breaks,break-service,break-coverage}.test.ts`, `lib/alerts/evaluate.test.ts`, `lib/db/rg-breaks.integration.test.ts`, `lib/db/account.integration.test.ts`, `e2e/breaks.spec.ts`, `scripts/regression-real.ts`, `.github/workflows/ci.yml` |
| Docs | `DECISIONS.md`, this file |

## Rollback options

### A. Code only

`git revert --no-commit <stage D commit>`, rebuild and restart. The tables stay and the old code ignores them, so **every break and every carried-over exclusion stops being enforced at once**. Users who self-excluded would get access back without asking. Tell them, or prefer fixing forward.

### B. Also drop the tables

After A, and after exporting the rows. `rg_excluded_emails` is the only record that a deleted user excluded themselves, so dropping it ends that exclusion for good.

```sql
DROP TABLE "rg_breaks";
DROP TABLE "rg_excluded_emails";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207020000_rg_breaks';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-07**: migration applied to the local database (new tables only; 1 user, 14,324 snapshots before and after, both new tables empty); committed and pushed with founder approval.

---

# Revert log - spread and total auto-settlement from the recorded line (2026-12-07)

Backlog #2 leftover (audit M12.01 gap).

## Restore point

- Git tag `pre-line-settlement` = `eade29e` (stage D, the commit before this change).
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-line-settlement-20261207.dump` (sha256 starts `2292bf7a92b76aeb`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261207030000_bet_line` adds two nullable columns to `bet_entries` (`selectionSide`, `line`); existing rows unchanged |
| Rules | new `lib/tracker/bet-line.ts`; `lib/tracker/settlement.ts` |
| Storage and type | `lib/types.ts`, `lib/mock/user-data.ts`, `lib/db/user-activity.ts` |
| Capture | `app/api/v1/tracker/route.ts`, `lib/api/schemas.ts`, `components/analyzer/track-bet-form.tsx`, `app/(app)/analyzer/[outcomeId]/page.tsx`, `components/tracker/create-bet-form.tsx`, `lib/tracker/csv.ts`, `app/api/v1/tracker/import/route.ts` |
| Tests | `lib/tracker/{bet-line,settlement,csv,auto-settle}.test.ts`, `lib/db/bet-line.integration.test.ts`, `e2e/bet-line.spec.ts`, `scripts/regression-real.ts`, `.github/workflows/ci.yml` |
| Docs | `DECISIONS.md`, this file; `AUDIT_UPDATE_2026-12-07.md` (scorecard after backlog #6, done in the same session) |

## Rollback options

### A. Code only

`git revert --no-commit <commit>`, rebuild and restart. The columns stay and are ignored; spread and total bets go back to manual settlement. Bets already auto-settled keep their results and their audit rows.

### B. Also drop the columns

After A, and only if no line data needs keeping (export it first):

```sql
ALTER TABLE "bet_entries" DROP COLUMN "selectionSide", DROP COLUMN "line";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207030000_bet_line';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-07**: migration applied to the local database (0 bets, 60 events, 14,324 snapshots before and after); committed with founder approval (not pushed).

---

# Revert log - bet ledger entries (backlog #11, 2026-12-07)

## Restore point

- Git tag `pre-ledger` = `0ac1b28` (the commit before this change).
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-ledger-20261207.dump` (sha256 starts `03c04fef8e260414`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261207040000_ledger_order` adds `seq` (serial) and two indexes to `ledger_entries`, which held no rows |
| Rules | new `lib/ledger/entries.ts` |
| Storage | `lib/db/user-activity.ts`, `lib/mock/user-data.ts`, `lib/user-activity.ts`, `lib/db/account.ts`; new `lib/db/ledger.ts` (backfill, reconciliation) |
| Tool | new `scripts/ledger.ts`, `npm run ledger` in `package.json` |
| Tests | new `lib/ledger/entries.test.ts`, `lib/db/ledger.integration.test.ts`; `lib/db/account.integration.test.ts`; `scripts/regression-real.ts` (checks, and cleanup now removes the test bet's ledger rows); `.github/workflows/ci.yml` |
| Docs | `DECISIONS.md`, this file |

## Rollback options

### A. Code only

`git revert --no-commit <commit>`, rebuild and restart. Bets stop writing ledger entries; existing entries stay and are ignored. Note that bets created afterwards won't have entries, so on re-applying, run `npm run ledger -- backfill --apply` and then `npm run ledger -- check`.

### B. Also remove the entries and the column

After A. Ledger rows are derived from bets and their settlements, so they can be rebuilt with the backfill later, but the reversal history (which corrections happened, and when) can't be:

```sql
DELETE FROM "ledger_entries";
DROP INDEX "ledger_entries_userId_seq_idx";
DROP INDEX "ledger_entries_betEntryId_idx";
ALTER TABLE "ledger_entries" DROP COLUMN "seq";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261207040000_ledger_order';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-07**: migration applied to the local database (0 bets, 0 ledger rows, 60 events, 14,324 snapshots before and after; `npm run ledger -- check` reconciles; backfill dry run 0; test:real 86/86, database unchanged); committed with founder approval (not pushed).

---

# Revert log - deposits, withdrawals and fees (audit M12.04, 2026-12-08)

## Restore point

- Git tag `pre-cash-movements` = `5921932`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-cash-movements-20261208.dump` (sha256 starts `d2798b366daaac55`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261208000000_cash_movements`: on `ledger_entries`, `betEntryId` becomes nullable, and adds `sportsbookId` and `reversesId` (unique) with foreign keys. No existing row changed |
| Rules | `lib/ledger/entries.ts` (cash-movement types, `cashMovementEntry`, `reversalOf`, `cashSummary`; reconcile ignores cash rows) |
| Storage | `lib/db/user-activity.ts`, `lib/mock/user-data.ts`, `lib/user-activity.ts` |
| API / UI | new `app/api/v1/tracker/cash/route.ts`, `lib/api/schemas.ts`, new `components/portfolio/cash-movements.tsx`, `app/(app)/portfolio/page.tsx` |
| Tests | `lib/ledger/entries.test.ts`, `lib/db/ledger.integration.test.ts`, new `e2e/cash-movements.spec.ts`, `scripts/regression-real.ts` (checks, and cleanup of its cash rows) |

## Rollback options

### A. Code only

`git revert --no-commit <commit>`, rebuild and restart. Recorded cash rows stay in the table; the reverted code ignores them (they have no bet, so the bet reconciliation skips them).

### B. Also undo the schema

After A. This deletes the user-entered cash movements, which can't be rebuilt, so export them first (`/api/v1/account/export`, or `SELECT * FROM ledger_entries WHERE "betEntryId" IS NULL`):

```sql
DELETE FROM "ledger_entries" WHERE "betEntryId" IS NULL;
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_reversesId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_sportsbookId_fkey";
DROP INDEX "ledger_entries_reversesId_key";
ALTER TABLE "ledger_entries" DROP COLUMN "reversesId", DROP COLUMN "sportsbookId";
ALTER TABLE "ledger_entries" ALTER COLUMN "betEntryId" SET NOT NULL;
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208000000_cash_movements';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-08**: migration applied to the local database (1 user, 0 bets, 0 ledger rows, 60 events, 14,324 snapshots before and after; ledger check reconciles; test:real 89/89 with its rows cleaned up); committed with founder approval (not pushed).

---

# Revert log - prediction positions in the ledger (2026-12-08)

## Restore point

- Git tag `pre-position-ledger` = `232acb5`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-position-ledger-20261208.dump` (sha256 starts `01455615b3f7a41c`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261208010000_position_ledger` adds `predictionPositionId` (nullable, FK RESTRICT, indexed) and CHECK `ledger_entries_one_owner` |
| Rules | `lib/ledger/entries.ts` (`reconcilePositions`, `expectedPositionBalance`, `entriesForExistingPosition`) |
| Storage / tools | `lib/db/user-activity.ts`, `lib/mock/user-data.ts`, `lib/db/ledger.ts`, `scripts/ledger.ts` |
| Tests | `lib/ledger/entries.test.ts`, `lib/db/ledger.integration.test.ts`, `lib/db/account.integration.test.ts` (position stake now counted), `scripts/regression-real.ts` (checks; cleanup deletes position ledger rows first) |

## Rollback options

### A. Code only

`git revert --no-commit <commit>`, rebuild and restart. Positions stop writing entries; existing position rows stay, and the reverted code ignores them. **Caution:** the database still refuses to delete a position that has ledger rows, and reverted code (account deletion included) deletes position ledger rows anyway, since it deletes by user. After revert, if a position needs deleting by hand, delete its ledger rows first.

### B. Also undo the schema

After A. Position ledger rows are derived from positions, so `npm run ledger -- backfill --apply` can rebuild them after a re-apply:

```sql
DELETE FROM "ledger_entries" WHERE "predictionPositionId" IS NOT NULL;
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_one_owner";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_predictionPositionId_fkey";
DROP INDEX "ledger_entries_predictionPositionId_idx";
ALTER TABLE "ledger_entries" DROP COLUMN "predictionPositionId";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208010000_position_ledger';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-08**: migration applied to the local database (1 user, 0 bets, 0 positions, 0 ledger rows, 60 events, 14,324 snapshots before and after; check reconciles bets and positions; backfill dry run 0); test:real 91/91, cleanup left nothing behind; committed with founder approval (not pushed).

---

# Revert log - CLV capture (2026-12-08)

## Restore point

- Git tag `pre-clv-capture` = `a148180`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-clv-capture-20261208.dump` (sha256 starts `b1ed728ce3f724c2`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261208020000_clv_capture` adds 5 nullable columns to `bet_entries` and marks existing closing prices `user` |
| Rules / runner | new `lib/clv/capture.ts`, `lib/db/clv.ts`, `scripts/clv.ts` (`npm run clv`), `package.json` |
| Wiring | `lib/user-activity.ts`, `lib/db/user-activity.ts`, `lib/mock/user-data.ts`, `lib/types.ts`, `app/api/v1/tracker/auto-settle/route.ts` |
| UI | new `components/tracker/clv-cell.tsx`, `app/(app)/tracker/page.tsx` |
| Tests | new `lib/clv/capture.test.ts`, `lib/db/clv.integration.test.ts`, `e2e/clv.spec.ts`; `lib/tracker/settlement.test.ts`; `scripts/regression-real.ts`; `.github/workflows/ci.yml` |

## Rollback options

### A. Code only

`git revert --no-commit <commit>`, rebuild and restart. Captured closing prices stay in `closingDecimalOdds` and keep feeding Portfolio's CLV average. To stop that too, clear them:

```sql
UPDATE "bet_entries" SET "closingDecimalOdds" = NULL WHERE "closingSource" = 'captured';
```

### B. Also undo the schema

After A (and the UPDATE above, if wanted):

```sql
ALTER TABLE "bet_entries" DROP COLUMN "closingSource", DROP COLUMN "closingSnapshotId", DROP COLUMN "closingObservedAt", DROP COLUMN "closingCheckedAt", DROP COLUMN "closingUnavailableReason";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208020000_clv_capture';
```

### C. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A.

## Change log

- **2026-12-08**: migration applied to the local database (1 user, 0 bets, 60 events, 14,324 snapshots before and after; `npm run clv -- capture` checked 0 bets); test:real 93/93 (real game: stale 17-hour-old price refused, reason recorded); committed with founder approval (not pushed).

---

# Revert log - scheduled odds and results ingestion (2026-12-08)

## Restore point

- Git tag `pre-scheduled-ingest` = `15dda8c`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-scheduled-ingest-20261208.dump` (sha256 starts `25861b23a6d9fa4c`).

## What changed

| Area | Files |
|---|---|
| Schema (additive) | `prisma/schema.prisma`; `prisma/migrations/20261208030000_ingestion_run_kind` adds `kind`, `league`, `creditsUsed` and an index to `ingestion_runs` |
| Planner / runner | new `lib/ingest/schedule.ts`, `lib/ingest/scheduler.ts`, `scripts/ingest-schedule.ts`; `package.json` (`ingest:schedule`); `.env.example` |
| Pipelines | `lib/ingest/pipeline.ts`, `lib/ingest/results-pipeline.ts` record kind, league and cost |
| Tests | new `lib/ingest/schedule.test.ts`, `lib/ingest/scheduler.integration.test.ts`; `scripts/regression-real.ts`; `.github/workflows/ci.yml` |

## Rollback options

### A. Stop it

Ctrl+C in the window running `npm run ingest:schedule`. Nothing else runs on a schedule; manual `npm run ingest` and `npm run ingest:results` work as before.

### B. Code only

`git revert --no-commit <commit>`, rebuild. The new columns stay and are ignored.

### C. Also undo the schema

After B. This loses the record of which runs were which and what they cost:

```sql
DROP INDEX "ingestion_runs_providerId_kind_league_startedAt_idx";
ALTER TABLE "ingestion_runs" DROP COLUMN "kind", DROP COLUMN "league", DROP COLUMN "creditsUsed";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208030000_ingestion_run_kind';
```

### D. Full restore

`pg_restore --clean --if-exists` from the backup above. This loses everything written since, so prefer A–C.

## Change log

- **2026-12-08**: migration applied to the local database (1 user, 0 bets, 60 events, 14,324 snapshots, 1,951 runs before and after; dry-run tick against live data planned 6 of 7 credits and called nothing); scheduler not started; test:real 88/88 (6 gate checks skipped by design: the account is already eligible); committed with founder approval (not pushed).

---

# Revert log - scheduled settlement and the settlement lock (2026-12-08)

## Restore point

- Git tag `pre-scheduled-settlement` = `9d13aad`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-scheduled-settlement-20261208.dump` (sha256 starts `2cc348d960419603`).
- No schema change.

## What changed

| Area | Files |
|---|---|
| Lock and condition | `lib/db/user-activity.ts` (row locks; `onlyIfStatus`), `lib/mock/user-data.ts` (`onlyIfStatus`), `lib/tracker/auto-settle.ts` (passes `onlyIfStatus: "open"`) |
| Scheduler | `lib/ingest/scheduler.ts` (`settleFinishedGames`), `scripts/ingest-schedule.ts` (reporting) |
| Tests | `lib/db/ledger.integration.test.ts` (race), `lib/ingest/scheduler.integration.test.ts` (finished game settles, limit event), `lib/db/clv.integration.test.ts` (fixture), `scripts/regression-real.ts` |

## Rollback

`git revert --no-commit <commit>`, rebuild, and restart the app and the scheduler. Bets settled by the scheduler stay settled, with `settledBy = "system"` and an audit line, exactly like Tracker-visit settlements. **Note:** reverting also removes the lock, which brings back the double-settlement race whenever two processes settle at once. To keep scheduler settlement off but keep the fix, revert only the `lib/ingest/scheduler.ts` change.

## Change log

- **2026-12-08**: built and tested; no database change; test:real 89/89 against the rebuilt app (database identical before and after); committed with founder approval (not pushed).

---

# Revert log - data-status banner and outage-aware quote freshness (audit M09.03, 2026-12-08)

## Restore point

- Git tag `pre-outage-banner` = `9b9afe9`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-outage-banner-20261208.dump` (sha256 starts `df65191008e17878`).
- No schema change, no data change.

## What changed

| Area | Files |
|---|---|
| Status logic | `lib/data-status/status.ts` (new, pure), `lib/db/data-status.ts` (new, queries), `lib/data-source.ts` (`getDataStatus`) |
| Banner | `components/data-status/data-status-banner.tsx` (new), `app/(app)/layout.tsx` |
| Outage-aware freshness | `lib/db/queries.ts` (`loadMarketViews` reads the circuit breaker; `buildMarketView` passes `providerAvailable`) |
| Tests | `lib/data-status/status.test.ts`, `lib/db/data-status.integration.test.ts`, `e2e/data-status.spec.ts` (new); `lib/db/queries.lines.test.ts` (Prisma mock gains `providerHealth`); `scripts/regression-real.ts` |
| Docs | `AUDIT_UPDATE_2026-12-08.md` (new scorecard); pointer in `AUDIT_UPDATE_2026-12-07.md` |

## Rollback

`git revert --no-commit <commit>`, then rebuild and restart the app. Nothing is stored, so nothing needs undoing in the database. To keep the banner but drop the freshness change, revert only the `lib/db/queries.ts` hunks and the Prisma mock line in `lib/db/queries.lines.test.ts`.

## Change log

- **2026-12-08**: built and tested; no database change; test:real 90/90 against the rebuilt app (banner shown as "stale", NFL listed; database identical before and after); committed with founder approval (not pushed).

---

# Revert log - per-request CSP nonce (audit §7 #12, 2026-12-08)

## Restore point

- Git tag `pre-csp-nonce` = `f97f78e`.
- Database backup taken first: `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-csp-nonce-20261208.dump` (sha256 starts `bd7d619008b8d4dc`).
- No schema change, no data change.

## What changed

| Area | Files |
|---|---|
| Policy | `lib/security/csp.ts` (new), `middleware.ts` (nonce per request, on request and response) |
| Rendering | `app/layout.tsx` (`dynamic = "force-dynamic"`: nothing pre-built) |
| Tests | `lib/security/csp.test.ts`, `e2e/csp.spec.ts` (new); `scripts/regression-real.ts` (nonce checks on 4 pages) |

## Rollback

`git revert --no-commit <commit>`, then rebuild (`npm run build`) and restart the app. The ten public pages go back to being pre-built and `script-src` back to `'unsafe-inline'`. **Don't** revert only `app/layout.tsx`: the nonce policy without per-request rendering blocks every script on the ten formerly static pages (the mutation check shows exactly that).

## Change log

- **2026-12-08**: built and tested; no database change; test:real 94/94 against the rebuilt app (every script on /, /login, /dashboard and /markets carries the nonce; database identical before and after); committed with founder approval (not pushed).

---

# Revert log - "Connected" label (2026-12-08)

- **Restore point:** git tag `pre-connected-label` = `a99766d`.
- **Database backup:** `C:\Users\decec\Desktop\EdgeHub-backups\edgehub-pre-connected-label-20261208.dump` (sha256 starts `421869d9ffae2b10`). No schema or data change.
- **Files:** `components/realtime/live-indicator.tsx` (label, tooltip), `app/(app)/alerts/page.tsx` (subtitle), `e2e/realtime.spec.ts` (expects the new label).
- **Rollback:** `git revert --no-commit <commit>`, rebuild, restart the app.
- **2026-12-08**: built and tested (e2e 82/82); test:real 94/94 against the rebuilt app (database identical before and after); committed with founder approval (not pushed).
