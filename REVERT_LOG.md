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
