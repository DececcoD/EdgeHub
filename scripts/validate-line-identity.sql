-- M03.01 line-identity validation (read-only). Run:
--   docker exec -i edgehub-db-1 psql -U edgehub -d edgehub < scripts/validate-line-identity.sql
-- Expected after the migration: checks 1-3 all 0 mixed/wrong, 4-5 all 0, 9 total = latest.
-- Checks 6-7 are fingerprints: compare before vs after a change; they must not move.
\pset footer off
\echo '== 1. Audit check: outcomes whose CURRENT quotes mix lines (by market type)'
select m."marketType", count(*) outcomes, sum(case when x.n>1 then 1 else 0 end) mixed
from (select o.id, count(distinct s.point) n from outcomes o join current_odds c on c."outcomeId"=o.id join odds_snapshots s on s.id=c."snapshotId" group by o.id) x
join outcomes o on o.id=x.id join markets m on m.id=o."marketId" group by 1 order by 1;
\echo '== 2. Outcomes whose FULL history mixes lines (spread/total, excluding legacy)'
select m."marketType", count(*) outcomes, sum(case when x.n>1 then 1 else 0 end) mixed
from (select s."outcomeId", count(distinct s.point) n from odds_snapshots s group by 1) x
join outcomes o on o.id=x."outcomeId" join markets m on m.id=o."marketId" where m."marketType" in ('spread','total') group by 1 order by 1;
\echo '== 3. Snapshots whose point is not the market line (spread: home=line, away=-line; total: line)'
select count(*) wrong_line from odds_snapshots s join outcomes o on o.id=s."outcomeId" join markets m on m.id=s."marketId"
where m."marketType" in ('spread','total') and m."lineKey" not in ('current','legacy-mixed-lines') and (
 (m."marketType"='spread' and s.point <> (case when o.side='home' then 1 else -1 end) * substring(m."lineKey" from 6)::numeric)
 or (m."marketType"='total' and s.point <> substring(m."lineKey" from 7)::numeric) or s.point is null);
\echo '== 4. Snapshot/outcome/market consistency (snapshot.marketId must equal its outcome market)'
select count(*) inconsistent from odds_snapshots s join outcomes o on o.id=s."outcomeId" where o."marketId" <> s."marketId";
\echo '== 5. Duplicate markets per (event, type, period, lineKey) and duplicate outcomes per (market, side)'
select (select count(*) from (select 1 from markets group by "eventId","marketType",period,"lineKey" having count(*)>1) a) dup_markets,
       (select count(*) from (select 1 from outcomes group by "marketId","canonicalKey" having count(*)>1) b) dup_outcomes;
\echo '== 6. History fingerprint (row count + hash of id, price, point, times - must not change)'
select count(*) snapshots, md5(string_agg(id||'|'||"decimalOdds"||'|'||coalesce(point::text,'')||'|'||"observedAt"||'|'||"fetchedAt"||'|'||"sportsbookId", ',' order by id)) content_hash from odds_snapshots;
\echo '== 7. Snapshots per market type and event (market type/event of each snapshot must not change)'
select md5(string_agg(s.id||'|'||m."marketType"||'|'||m."eventId", ',' order by s.id)) type_event_hash from odds_snapshots s join markets m on m.id=s."marketId";
\echo '== 8. Markets by type and key class'
select "marketType", case when "lineKey" in ('current') then 'current' when "lineKey"='legacy-mixed-lines' then 'legacy' else 'line' end k, status, count(*), sum((select count(*) from odds_snapshots s where s."marketId"=markets.id)) snaps, sum((select count(*) from current_odds c join outcomes o on o.id=c."outcomeId" where o."marketId"=markets.id)) cur
from markets group by 1,2,3 order by 1,2,3;
\echo '== 9. current_odds pointing at the latest snapshot of its outcome+book (must be all)'
select count(*) total, sum(case when c."snapshotId" = (select s.id from odds_snapshots s where s."outcomeId"=c."outcomeId" and s."sportsbookId"=c."sportsbookId" order by s."fetchedAt" desc, s."observedAt" desc, s.id desc limit 1) then 1 else 0 end) latest from current_odds c;
\echo '== 10. Derived history kept: opportunity/consensus snapshots'
select (select count(*) from opportunity_snapshots) opp, (select count(*) from consensus_snapshots) cons, (select count(*) from opportunity_snapshots os where not exists (select 1 from outcomes o where o.id=os."outcomeId")) orphan_opp;
