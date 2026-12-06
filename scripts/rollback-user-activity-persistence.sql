-- Reverses prisma/migrations/20261206070000_user_activity_persistence (sprint stage 6).
--
-- Usually NOT needed: the migration only adds things, so reverting the code
-- alone is safe and keeps all saved user activity (old code ignores the new
-- tables and columns). Use this only to return the schema to exactly what it
-- was before. See REVERT_LOG.md.
--
-- It refuses to run if any user activity has been saved since the migration,
-- because dropping the new tables/columns would delete it. Back up first
-- (pg_dump), then confirm explicitly:
--
--   docker exec -i edgehub-db-1 psql -U edgehub -d edgehub -v ON_ERROR_STOP=1 \
--     -c "SET edgehub.confirm_drop_user_activity = 'yes'" -f - < scripts/rollback-user-activity-persistence.sql
--
-- (Without the SET it stops before changing anything.)

BEGIN;

DO $$
DECLARE
  saved bigint;
BEGIN
  SELECT (SELECT count(*) FROM prediction_positions)
       + (SELECT count(*) FROM ai_usage_days)
       + (SELECT count(*) FROM alert_events)
       + (SELECT count(*) FROM alerts)
       + (SELECT count(*) FROM bet_entries)
       + (SELECT count(*) FROM watchlist_items)
    INTO saved;
  IF saved > 0 AND coalesce(current_setting('edgehub.confirm_drop_user_activity', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'Refusing to roll back: % saved user-activity rows would be partly or wholly lost. Back up first, then SET edgehub.confirm_drop_user_activity = ''yes''.', saved;
  END IF;
END $$;

ALTER TABLE "alert_events" DROP CONSTRAINT "alert_events_userId_fkey";
ALTER TABLE "alert_events" DROP CONSTRAINT "alert_events_alertId_fkey";

DROP TABLE "ai_usage_days";
DROP TABLE "prediction_positions";
DROP TYPE "PredictionPositionStatus";

DROP INDEX "alert_events_userId_triggeredAt_idx";
DROP INDEX "alerts_userId_createdAt_idx";
DROP INDEX "alerts_status_idx";
DROP INDEX "bet_settlements_betEntryId_settledAt_idx";
DROP INDEX "watchlist_items_watchlistId_outcomeId_key";
DROP INDEX "watchlists_userId_name_key";

ALTER TABLE "bet_entries" DROP COLUMN "eventLabel", DROP COLUMN "leagueKey", DROP COLUMN "oddsAmerican", DROP COLUMN "selectionLabel";
ALTER TABLE "alerts" DROP COLUMN "lastTriggeredAt", DROP COLUMN "subjectLabel";

-- The old schema requires every fired event to belong to an alert.
DELETE FROM "alert_events" WHERE "alertId" IS NULL;
ALTER TABLE "alert_events" DROP COLUMN "userId", ALTER COLUMN "alertId" SET NOT NULL;
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "alerts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206070000_user_activity_persistence';

COMMIT;
