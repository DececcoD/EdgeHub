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

