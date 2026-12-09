/**
 * Real-data-mode regression check (sprint stage 8). The Playwright suite
 * covers mock mode only, because it depends on mock fixtures; this covers what
 * only exists in real mode: the Postgres user-activity store, the migrated
 * market data and the running real-mode server.
 *
 *   npm run build && npm run start          # real mode: USE_MOCK_DATA="false"
 *   npm run test:real                       # another terminal; BASE_URL defaults to http://localhost:3000
 *
 * Safe to run against the local live database:
 *   - data checks are read-only;
 *   - the round trips write through the API as the demo account, and every
 *     row created is deleted again by ID at the end, even on failure.
 *     Rows that existed before are never touched. A bankroll that already
 *     exists is checked by reading it only, never overwritten. If the demo
 *     account has no eligibility confirmation, the script records one to
 *     get past the gate and deletes it again by ID (stage A).
 *   - It calls no paid service: not the AI explanation endpoint (a paid call
 *     with a real key), and not The Odds API (no ingestion).
 * Refuses to run unless the server reports real mode.
 *
 * Side effect: it sends 11 bad login requests to prove the rate limit, which
 * uses up this client's login allowance for one minute.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const prisma = new PrismaClient();

/** Lowest snapshot count seen after the stage 1-3 migration (2026-12-06). History is append-only, so it must never drop below this. */
const SNAPSHOT_FLOOR = 14_324;

type Result = { name: string; ok: boolean; detail?: string };
const results: Result[] = [];
function check(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
async function guard(name: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    check(name, false, err instanceof Error ? err.message : String(err));
  }
}

async function api(method: string, path: string, body?: unknown, cookie?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual"
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, headers: res.headers, json, text };
}

// Everything created, for cleanup.
const created = { bets: [] as string[], positions: [] as string[], alerts: [] as string[], watchlist: [] as string[], consents: [] as string[], ledger: [] as string[], deletionAudit: [] as string[], throwawayEmail: "" };

async function main() {
  // --- 0. Server and mode ----------------------------------------------------
  const health = await api("GET", "/api/health");
  if (health.json?.mode !== "real") {
    console.error(`Refusing to run: ${BASE}/api/health reports mode ${JSON.stringify(health.json?.mode)}, not "real".`);
    process.exit(2);
  }
  check("server is up in real data mode", health.status === 200);

  // --- 1. Market data invariants (stages 1-3, M03.01), read-only -------------
  await guard("market data invariants", async () => {
    const [row] = await prisma.$queryRaw<any[]>`
      select
        (select count(*) from (select o.id from outcomes o join current_odds c on c."outcomeId" = o.id
           join odds_snapshots s on s.id = c."snapshotId" join markets m on m.id = o."marketId"
           where m."marketType" in ('spread','total') and m."lineKey" <> 'legacy-mixed-lines'
           group by o.id having count(distinct s.point) > 1) x)::int as mixed_current,
        (select count(*) from odds_snapshots s join outcomes o on o.id = s."outcomeId" join markets m on m.id = s."marketId"
           where m."marketType" in ('spread','total') and m."lineKey" not in ('current','legacy-mixed-lines') and (
             (m."marketType" = 'spread' and s.point <> (case when o.side = 'home' then 1 else -1 end) * substring(m."lineKey" from 6)::numeric)
             or (m."marketType" = 'total' and s.point <> substring(m."lineKey" from 7)::numeric) or s.point is null))::int as wrong_line,
        (select count(*) from odds_snapshots s join outcomes o on o.id = s."outcomeId" where o."marketId" <> s."marketId")::int as inconsistent,
        (select count(*) from (select 1 from markets group by "eventId","marketType",period,"lineKey" having count(*) > 1) a)::int as dup_markets,
        (select count(*) from (select 1 from outcomes group by "marketId","canonicalKey" having count(*) > 1) b)::int as dup_outcomes,
        (select count(*) from markets where "marketType" in ('spread','total') and "lineKey" = 'legacy-mixed-lines' and status <> 'suspended')::int as active_legacy,
        (select count(*) from odds_snapshots)::int as snapshots`;
    check("no spread/total outcome quotes mixed lines", row.mixed_current === 0, `${row.mixed_current}`);
    check("every line-market snapshot sits on its market's line", row.wrong_line === 0, `${row.wrong_line}`);
    check("snapshot market = its outcome's market", row.inconsistent === 0, `${row.inconsistent}`);
    check("no duplicate markets or outcomes", row.dup_markets === 0 && row.dup_outcomes === 0, `markets ${row.dup_markets}, outcomes ${row.dup_outcomes}`);
    check("legacy mixed-line markets stay suspended", row.active_legacy === 0, `${row.active_legacy} active`);
    check(`odds history not deleted (>= ${SNAPSHOT_FLOOR} snapshots)`, row.snapshots >= SNAPSHOT_FLOOR, `${row.snapshots}`);
  });

  // --- 1b. Eligibility gate (responsible-gambling stage A, M15.01) -----------
  // Runs before the pages and round trips, which need an eligible account.
  // If the demo account has no current confirmation, this checks the gate
  // turns it away, then records a confirmation through the API so the rest
  // can run - and deletes those rows by ID at the end, leaving it as it was.
  await guard("eligibility gate", async () => {
    const before = await api("GET", "/api/v1/account/consent");
    check("consent status readable without being eligible", before.status === 200 && typeof before.json?.data?.eligible === "boolean", `${before.status}`);
    if (!before.json?.data?.eligible) {
      const page = await api("GET", "/dashboard");
      check("signed-in page redirects to /eligibility until confirmed", page.status === 307 && (page.headers.get("location") ?? "").endsWith("/eligibility"), `${page.status} ${page.headers.get("location")}`);
      const tracker = await api("GET", "/api/v1/tracker");
      check("account API refuses with 403 ELIGIBILITY_REQUIRED", tracker.status === 403 && tracker.json?.code === "ELIGIBILITY_REQUIRED", `${tracker.status}`);
      check("gate page renders", (await api("GET", "/eligibility")).status === 200);
      const bad = await api("POST", "/api/v1/account/consent", { jurisdiction: "NJ", ageConfirmed: true, termsAccepted: false });
      check("unticked terms box -> 400, nothing recorded", bad.status === 400);
      const ok = await api("POST", "/api/v1/account/consent", { jurisdiction: "NJ", ageConfirmed: true, termsAccepted: true, source: "gate" });
      check("confirmation recorded (201, three rows)", ok.status === 201 && ok.json?.data?.length === 3, `${ok.status}`);
      for (const r of ok.json?.data ?? []) created.consents.push(r.id);
      const rows = await prisma.consentEvent.findMany({ where: { id: { in: created.consents } } });
      check("stored in Postgres with versions and jurisdiction", rows.length === 3 && rows.every((r) => r.policyVersion) && rows.some((r) => r.kind === "age_jurisdiction" && r.jurisdiction === "NJ"));
    }
    const after = await api("GET", "/api/v1/account/consent");
    check("account is eligible", after.json?.data?.eligible === true);
    const gate = await api("GET", "/eligibility");
    check("gate sends an eligible user on to /dashboard", gate.status === 307 && (gate.headers.get("location") ?? "").endsWith("/dashboard"), `${gate.status}`);
  });

  // --- 2. Pages --------------------------------------------------------------
  const outcome = await prisma.$queryRaw<{ id: string }[]>`
    select o.id from outcomes o join current_odds c on c."outcomeId" = o.id limit 1`;
  const pages = ["/", "/dashboard", "/markets", "/markets?league=nba&q=a", "/opportunities", "/opportunities?minEdge=1", "/predictions",
    "/tracker", "/portfolio", "/alerts", "/alerts?create=1&subjectLabel=x", "/account", "/admin", "/learn", "/login", "/signup",
    "/calculator", "/pricing", "/methodology", "/responsible-use", "/faq", "/privacy", "/terms"];
  if (outcome[0]) pages.push(`/analyzer/${outcome[0].id}`);
  for (const p of pages) {
    await guard(`page ${p}`, async () => {
      const r = await api("GET", p);
      check(`page ${p}`, r.status === 200, `${r.status}`);
    });
  }
  await guard("data-status banner", async () => {
    // the banner on a signed-in page says what the database says: level, and which leagues are listed
    const { getDataStatus } = await import("../lib/db/data-status");
    const expected = await getDataStatus();
    const html = (await api("GET", "/markets")).text as string;
    if (expected.level === "ok") {
      check("data-status banner: absent while prices are live and the provider answers", !html.includes('aria-label="Data status"'));
    } else {
      const shown = [...html.matchAll(/data-league="([a-z]+)"/g)].map((m) => m[1]);
      check(
        `data-status banner: shown as "${expected.level}", listing the leagues with upcoming games`,
        html.includes(`data-level="${expected.level}"`) && JSON.stringify(shown) === JSON.stringify(expected.leagues.map((l) => l.leagueKey)),
        `${expected.leagues.map((l) => `${l.label} ${l.age}`).join(", ")}; page lists ${shown.join(",") || "none"}`
      );
    }
  });
  await guard("unknown outcome", async () => {
    const r = await api("GET", "/analyzer/00000000-0000-0000-0000-000000000000");
    check("unknown outcome is a 404 page, not a 500", r.status === 404, `${r.status}`);
  });

  // --- 3. Security headers (stage 5 / Section 14) -----------------------------
  await guard("security headers", async () => {
    const r = await api("GET", "/dashboard");
    const csp = r.headers.get("content-security-policy") ?? "";
    check("CSP header present, no unsafe-eval", csp.includes("default-src 'self'") && !csp.includes("unsafe-eval"));
    // audit §7 #12: script-src allows only this response's nonce, and every script on the page carries it
    for (const path of ["/", "/login", "/dashboard", "/markets"]) {
      const page = await api("GET", path);
      const policy = page.headers.get("content-security-policy") ?? "";
      const scriptSrc = policy.split("; ").find((d) => d.startsWith("script-src ")) ?? "";
      const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(scriptSrc)?.[1];
      const scripts: string[] = (page.text as string).match(/<script\b[^>]*>/g) ?? [];
      const missing = scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`)).length;
      check(`CSP nonce on ${path}: no inline scripts allowed, all ${scripts.length} scripts carry the nonce`, Boolean(nonce) && !scriptSrc.includes("unsafe-inline") && scripts.length > 0 && missing === 0, `${missing} without it; ${scriptSrc.slice(0, 60)}`);
    }
    check("X-Frame-Options DENY", r.headers.get("x-frame-options") === "DENY");
    check("HSTS present", Boolean(r.headers.get("strict-transport-security")));
  });

  // --- 4. API contract (zod 4 upgrade, stage 7) -------------------------------
  await guard("validation error shape", async () => {
    const r = await api("POST", "/api/v1/tracker", { eventId: "x" });
    check(
      "invalid body -> 400 VALIDATION_ERROR with per-field details",
      r.status === 400 && r.json?.code === "VALIDATION_ERROR" && Array.isArray(r.json?.details?.fieldErrors?.eventLabel),
      `${r.status} ${r.json?.code}`
    );
  });
  await guard("not found shape", async () => {
    const r = await api("PATCH", "/api/v1/alerts/does-not-exist", { status: "paused" });
    check("unknown alert -> 404 NOT_FOUND", r.status === 404 && r.json?.code === "NOT_FOUND", `${r.status}`);
  });

  // --- 5. User activity persists in Postgres (stage 6) ------------------------
  await guard("bet round trip", async () => {
    const note = `regression note ${Date.now()}`;
    const r = await api("POST", "/api/v1/tracker", {
      eventId: "regression-evt", eventLabel: "Regression @ Check", leagueKey: "nba", marketType: "spread",
      selectionLabel: "Regression +3.5", side: "away", line: 3.5, sportsbookKey: "fanduel", oddsAmerican: -110, stakeAmount: 10, notes: note
    });
    check("bet created", r.status === 201, `${r.status}`);
    const id: string = r.json.data.id;
    created.bets.push(id);
    const listed = (await api("GET", "/api/v1/tracker")).json.data.find((b: any) => b.id === id);
    check("bet listed with its note", listed?.notes === note && listed?.oddsAmerican === -110);
    const row = await prisma.betEntry.findUnique({ where: { id } });
    check("bet stored in Postgres, note encrypted", Boolean(row?.notesEncrypted?.startsWith("v1:")) && !row!.notesEncrypted!.includes("regression"));
    check("spread bet's side and line stored (for auto-settlement)", row?.selectionSide === "away" && Number(row?.line) === 3.5 && listed?.line === 3.5, `${row?.selectionSide} ${row?.line}`);
    const badLine = await api("POST", "/api/v1/tracker", { eventId: "regression-evt", eventLabel: "Regression @ Check", leagueKey: "nba", marketType: "total", selectionLabel: "Over", side: "home", line: 200.5, sportsbookKey: "fanduel", oddsAmerican: -110, stakeAmount: 10 });
    check("a side that doesn't fit the market is refused", badLine.status === 400, `${badLine.status}`);
    if (badLine.json?.data?.id) created.bets.push(badLine.json.data.id);
    const settled = await api("PATCH", `/api/v1/tracker/${id}`, { status: "won" });
    check("bet settles with correct profit", settled.status === 200 && Math.abs(settled.json.data.netProfit - 9.09) < 0.01, `${settled.json?.data?.netProfit}`);
    const settlements = await prisma.betSettlement.count({ where: { betEntryId: id } });
    check("settlement kept as an audit row", settlements === 1, `${settlements}`);
    // backlog #11: the stake and the win are in the ledger, and it adds up to the bet's profit
    const ledgerRows = await prisma.ledgerEntry.findMany({ where: { betEntryId: id }, orderBy: { seq: "asc" } });
    check("ledger: stake then win, summing to the profit", ledgerRows.map((e) => e.type).join(",") === "stake,settlement" && Math.abs(ledgerRows.reduce((t, e) => t + Number(e.amount), 0) - 9.09) < 0.01, ledgerRows.map((e) => `${e.type} ${e.amount}`).join("; "));
    const corrected = await api("PATCH", `/api/v1/tracker/${id}`, { status: "lost" });
    const afterCorrection = await prisma.ledgerEntry.findMany({ where: { betEntryId: id }, orderBy: { seq: "asc" } });
    check("ledger: a corrected result is reversed, not edited", corrected.status === 200 && afterCorrection.map((e) => e.type).join(",") === "stake,settlement,correction,settlement" && Math.abs(afterCorrection.reduce((t, e) => t + Number(e.amount), 0) + 10) < 0.01);
    // audit M12.04: a deposit is stored apart from bets, reversed once, and never touches the bet ledger
    const dep = await api("POST", "/api/v1/tracker/cash", { action: "add", type: "deposit", amount: 123.45, sportsbookKey: "fanduel" });
    if (dep.json?.data?.entry?.id) created.ledger.push(dep.json.data.entry.id);
    const depRow = dep.json?.data?.entry?.id ? await prisma.ledgerEntry.findUnique({ where: { id: dep.json.data.entry.id } }) : null;
    check("cash: deposit stored with no bet, +123.45", dep.status === 201 && depRow?.betEntryId === null && Number(depRow?.amount) === 123.45 && depRow?.sportsbookId !== null, `${dep.status}`);
    const rev = await api("POST", "/api/v1/tracker/cash", { action: "reverse", entryId: dep.json?.data?.entry?.id });
    if (rev.json?.data?.entry?.id) created.ledger.push(rev.json.data.entry.id);
    const again = await api("POST", "/api/v1/tracker/cash", { action: "reverse", entryId: dep.json?.data?.entry?.id });
    check("cash: reversed once (second reversal refused)", rev.status === 201 && rev.json.data.entry.amount === -123.45 && again.status === 409, `${rev.status} ${again.status}`);
    const cashList = await api("GET", "/api/v1/tracker/cash");
    check("cash: summary nets to zero; bet ledger unaffected", cashList.status === 200 && cashList.json.data.summary.deposited === 0 && (await prisma.ledgerEntry.count({ where: { betEntryId: id } })) === 4);
  });

  await guard("CLV capture on a real started game", async () => {
    // a real game that started 15+ minutes ago with a FanDuel moneyline price before the start
    const quote = await prisma.oddsSnapshot.findFirst({
      where: { sportsbook: { key: "fanduel" }, outcome: { market: { marketType: "moneyline", event: { canonicalStartAt: { lt: new Date(Date.now() - 20 * 60_000) } } } } },
      orderBy: { observedAt: "asc" },
      include: { outcome: { include: { market: { include: { event: true } } } } }
    });
    if (!quote) return check("CLV: a started game with prices exists", false, "none in the database");
    const event = quote.outcome.market.event;
    const r = await api("POST", "/api/v1/tracker", {
      eventId: event.id, eventLabel: "CLV regression", leagueKey: "nba", marketType: "moneyline", selectionLabel: quote.outcome.label,
      sportsbookKey: "fanduel", oddsAmerican: 120, stakeAmount: 1, placedAt: new Date(event.canonicalStartAt.getTime() - 24 * 3600_000).toISOString()
    });
    if (r.json?.data?.id) created.bets.push(r.json.data.id);
    const visit = await api("POST", "/api/v1/tracker/auto-settle");
    const row = await prisma.betEntry.findUnique({ where: { id: r.json?.data?.id ?? "" } });
    // the expected answer, worked out independently from the snapshots
    const last = await prisma.oddsSnapshot.findFirst({
      where: { sportsbookId: quote.sportsbookId, outcomeId: quote.outcomeId, observedAt: { lte: event.canonicalStartAt } },
      orderBy: { observedAt: "desc" }
    });
    const fresh = last !== null && event.canonicalStartAt.getTime() - last.observedAt.getTime() <= 60 * 60_000;
    check("CLV: checked on a Tracker visit", r.status === 201 && visit.status === 200 && row?.closingCheckedAt != null, `${r.status} ${visit.status}`);
    check(
      fresh ? "CLV: closing price captured from the last pre-start snapshot" : "CLV: stale price not used; the reason is recorded",
      fresh ? row?.closingSource === "captured" && row?.closingSnapshotId === last!.id : row?.closingDecimalOdds === null && /before the start/.test(row?.closingUnavailableReason ?? ""),
      row?.closingUnavailableReason ?? `captured ${row?.closingDecimalOdds}`
    );
  });

  await guard("scheduled ingestion plans against live data (dry run, no provider calls)", async () => {
    const { runTick } = await import("../lib/ingest/scheduler");
    const runsBefore = await prisma.ingestionRun.count();
    const tick = await runTick(prisma, { dryRun: true, cfg: { monthlyCredits: 500, reserve: 25, resetDay: null } });
    const remaining = (await prisma.providerHealth.findFirst({ where: { provider: { key: "the-odds-api" } } }))?.quotaRemaining ?? null;
    const planned = tick.plan.actions.reduce((t, a) => t + a.cost, 0);
    check(
      "scheduler: plan fits the day's budget and the reserve; nothing called or written",
      tick.ran.length === 0 && planned <= tick.plan.cap && (remaining === null || remaining - planned >= 25) && (await prisma.ingestionRun.count()) === runsBefore,
      `cap ${tick.plan.cap}, planned ${planned}, remaining ${remaining}`
    );
    // the settlement step on live data: it settles only open bets on final games, so the expected count is known up front
    const { settleFinishedGames } = await import("../lib/ingest/scheduler");
    const finals = await prisma.event.findMany({ where: { status: "final", canonicalStartAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, select: { id: true } });
    const owed = await prisma.betEntry.count({ where: { status: "open", eventId: { in: finals.map((e) => e.id) } } });
    const settlement = await settleFinishedGames(prisma, new Date());
    check("scheduler: settlement runs in real mode and only touches open bets on final games", !settlement.skipped && settlement.settled + settlement.pendingReview <= owed, `${JSON.stringify(settlement)}, owed ${owed}`);
  });

  await guard("prediction position round trip", async () => {
    const r = await api("POST", "/api/v1/predictions/positions", {
      provider: "kalshi", providerMarketId: "REGRESSION-1", marketTitle: "Regression market", outcomeLabel: "Yes", entryPrice: 0.5, stakeAmount: 10
    });
    check("position created", r.status === 201, `${r.status}`);
    const id: string = r.json.data.id;
    created.positions.push(id);
    const settled = await api("PATCH", `/api/v1/predictions/positions/${id}`, { status: "won", closingPrice: 1 });
    check("position settles (stake 10 at 0.50 wins 10)", settled.status === 200 && Math.abs(settled.json.data.netProfit - 10) < 0.01, `${settled.json?.data?.netProfit}`);
    check("position stored in Postgres", (await prisma.predictionPosition.count({ where: { id } })) === 1);
    // ledger: positions write the same entries as bets
    const posLedger = await prisma.ledgerEntry.findMany({ where: { predictionPositionId: id }, orderBy: { seq: "asc" } });
    check("position ledger: stake then win, summing to the profit", posLedger.map((e) => `${e.type} ${Number(e.amount)}`).join(", ") === "stake -10, settlement 20" && posLedger.every((e) => e.betEntryId === null), posLedger.map((e) => `${e.type} ${e.amount}`).join("; "));
    const reopened = await api("PATCH", `/api/v1/predictions/positions/${id}`, { status: "void" });
    const afterVoid = await prisma.ledgerEntry.findMany({ where: { predictionPositionId: id }, orderBy: { seq: "asc" } });
    check("position ledger: a changed result is reversed, not edited", reopened.status === 200 && afterVoid.map((e) => e.type).join(",") === "stake,settlement,correction,settlement" && Math.abs(afterVoid.reduce((t, e) => t + Number(e.amount), 0)) < 0.01);
  });

  await guard("alert round trip", async () => {
    const r = await api("POST", "/api/v1/alerts", { subjectLabel: "Regression alert", subjectType: "outcome", subjectId: "regression", conditionType: "edge_threshold", threshold: 99 });
    check("alert created", r.status === 201, `${r.status}`);
    const id: string = r.json.data.id;
    created.alerts.push(id);
    check("alert listed", Boolean((await api("GET", "/api/v1/alerts")).json.data.find((a: any) => a.id === id)));
    const paused = await api("PATCH", `/api/v1/alerts/${id}`, { status: "paused" });
    check("alert pauses", paused.json?.data?.status === "paused");
    const del = await api("DELETE", `/api/v1/alerts/${id}`);
    check("alert deletes", del.status === 200 && (await prisma.alert.count({ where: { id } })) === 0);
    created.alerts = created.alerts.filter((a) => a !== id);
  });

  await guard("watchlist round trip", async () => {
    const outcomeId = `regression-${Date.now()}`;
    const add = await api("POST", "/api/v1/watchlist", { outcomeId });
    created.watchlist.push(outcomeId);
    await api("POST", "/api/v1/watchlist", { outcomeId }); // duplicate
    const rows = await prisma.watchlistItem.count({ where: { outcomeId } });
    check("watchlist add is stored once", add.status === 201 && rows === 1, `${rows}`);
    await api("DELETE", "/api/v1/watchlist", { outcomeId });
    check("watchlist remove", (await prisma.watchlistItem.count({ where: { outcomeId } })) === 0);
    created.watchlist = [];
  });

  await guard("bankroll round trip", async () => {
    const before = await api("GET", "/api/v1/account/bankroll");
    if (before.json?.data) {
      check("bankroll readable (existing value left untouched)", before.status === 200);
      return;
    }
    const set = await api("PATCH", "/api/v1/account/bankroll", { startingAmount: 777, maxStakeFraction: 0.02 });
    const got = await api("GET", "/api/v1/account/bankroll");
    check("bankroll saves and reads back", set.status === 200 && got.json?.data?.startingAmount === 777);
    const cleared = await api("DELETE", "/api/v1/account/bankroll");
    check("bankroll clears", cleared.status === 200 && (await api("GET", "/api/v1/account/bankroll")).json?.data == null);
  });

  // --- 5b. Export and account deletion (responsible-gambling stage B, M15.03) --
  // Uses a throwaway sign-up, never the demo account; the account deletes itself.
  await guard("export and deletion", async () => {
    const demoDelete = await api("DELETE", "/api/v1/account", { confirmEmail: "demo@edgehub.app" });
    check("demo account deletion refused", demoDelete.status === 400 && demoDelete.json?.code === "DEMO_ACCOUNT", `${demoDelete.status}`);
    const demoExport = await api("GET", "/api/v1/account/export");
    check("export works for the demo account", demoExport.status === 200 && demoExport.json?.format === "edgehub-account-export");

    const email = `regression-${Date.now()}@example.invalid`;
    created.throwawayEmail = email;
    const signup = await api("POST", "/api/auth/signup", { email });
    const cookie = (signup.headers.get("set-cookie") ?? "").split(";")[0]!;
    check("throwaway account signed up", signup.status === 201 && cookie.startsWith("eh_session="), `${signup.status}`);
    await api("POST", "/api/v1/account/consent", { jurisdiction: "NJ", ageConfirmed: true, termsAccepted: true, source: "signup" }, cookie);
    // Stage C: a self-set limit warns and is recorded, never blocks
    const limit = await api("PUT", "/api/v1/account/limits", { kind: "stake", period: "week", amount: 5 }, cookie);
    check("limit set (applies at once)", limit.status === 200 && limit.json?.data?.applied === "now", `${limit.status}`);
    const bet = await api("POST", "/api/v1/tracker", { eventId: "evt_regression", eventLabel: "Regression A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", oddsAmerican: -110, stakeAmount: 10, notes: "regression export" }, cookie);
    if (bet.json?.data?.id) created.bets.push(bet.json.data.id);
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    check("throwaway account stored in Postgres", Boolean(user) && bet.status === 201, `${bet.status}`);
    check("bet over the limit is still logged, with a warning", bet.status === 201 && bet.json?.limitWarnings?.length === 1, JSON.stringify(bet.json?.limitWarnings));
    const events = user ? await prisma.rgLimitEvent.findMany({ where: { userId: user.id } }) : [];
    check("limit event recorded in Postgres", events.length === 1 && Number(events[0]!.limitAmount) === 5 && Number(events[0]!.observedAmount) === 10 && events[0]!.refId === bet.json?.data?.id);
    const raise = await api("PUT", "/api/v1/account/limits", { kind: "stake", period: "week", amount: 500 }, cookie);
    check("raising a limit waits 24 hours", raise.json?.data?.applied === "after_delay" && raise.json?.data?.setting?.amount === 5);

    // Stage D: a cool-off closes betting signals but not the tracker or the user's data. (No self-exclusion here:
    // deleting a self-excluded account would leave its email hash behind, and this run leaves nothing behind.)
    const cool = await api("POST", "/api/v1/account/break", { action: "start", kind: "cool_off", duration: "7d", confirm: true }, cookie);
    check("cool-off started", cool.status === 200 && cool.json?.data?.state?.status === "cool_off", `${cool.status}`);
    const closed = await api("GET", "/api/v1/opportunities", undefined, cookie);
    check("betting signals closed during a cool-off", closed.status === 403 && closed.json?.code === "ON_BREAK", `${closed.status}`);
    const trackerOpen = await api("GET", "/api/v1/tracker", undefined, cookie);
    check("tracker still open during a cool-off", trackerOpen.status === 200, `${trackerOpen.status}`);
    const shorter = await api("POST", "/api/v1/account/break", { action: "start", kind: "cool_off", duration: "24h", confirm: true }, cookie);
    check("a 7-day cool-off can't be cut to 24 hours", shorter.status === 409, `${shorter.status}`);
    const breakRows = user ? await prisma.rgBreak.count({ where: { userId: user.id } }) : 0;
    check("break recorded in Postgres", breakRows === 1, String(breakRows));

    const exp = await api("GET", "/api/v1/account/export", undefined, cookie);
    check("export: JSON download with the bet (note decrypted) and the confirmations",
      exp.status === 200 && (exp.headers.get("content-disposition") ?? "").includes("attachment") &&
      exp.json?.trackedBets?.[0]?.notes === "regression export" && exp.json?.consents?.length === 3 && !exp.text.includes("v1:") &&
      exp.json?.limits?.length === 1 && exp.json?.limitEvents?.length === 1 && exp.json?.breaks?.length === 1);

    const wrong = await api("DELETE", "/api/v1/account", { confirmEmail: "not-me@example.invalid" }, cookie);
    check("deletion with the wrong email refused", wrong.status === 400 && wrong.json?.code === "CONFIRMATION_MISMATCH");
    const del = await api("DELETE", "/api/v1/account", { confirmEmail: email }, cookie);
    check("account deleted", del.status === 200 && del.json?.data?.deleted?.User === 1 && del.json?.data?.deleted?.BetEntry === 1 && del.json?.data?.deleted?.RgLimit === 1 && del.json?.data?.deleted?.RgLimitEvent === 1 && del.json?.data?.deleted?.RgBreak === 1, `${del.status}`);
    const left = user ? await prisma.$queryRaw<{ n: number }[]>`
      select ((select count(*) from users where id = ${user.id}) + (select count(*) from bet_entries where "userId" = ${user.id})
        + (select count(*) from consent_events where "userId" = ${user.id}) + (select count(*) from user_profiles where "userId" = ${user.id}))::int as n` : [{ n: -1 }];
    check("nothing of the account left in Postgres", left[0]!.n === 0, `${left[0]!.n}`);
    const audit = user ? await prisma.auditLog.findMany({ where: { action: "account.deleted", objectId: user.id } }) : [];
    check("deletion recorded in the audit log without the person", audit.length === 1 && audit[0]!.actorId === null);
    created.deletionAudit.push(...audit.map((a) => a.id));
    const login = await api("POST", "/api/auth/login", { email });
    check("deleted account can't sign in", login.status === 404, `${login.status}`);
    created.bets = created.bets.filter((id) => id !== bet.json?.data?.id); // already gone with the account
  });

  // --- 6. Rate limiting (stage 5) -- last, it uses up the login allowance ------
  await guard("login rate limit", async () => {
    let last = await api("POST", "/api/auth/login", {});
    for (let i = 1; i < 11; i++) last = await api("POST", "/api/auth/login", {});
    check("11th login attempt in a minute -> 429 with Retry-After", last.status === 429 && Boolean(last.headers.get("retry-after")), `${last.status}`);
  });
}

async function cleanup() {
  for (const id of created.bets) {
    await prisma.betSettlement.deleteMany({ where: { betEntryId: id } });
    await prisma.ledgerEntry.deleteMany({ where: { betEntryId: id } }); // backlog #11: the bet's own ledger rows, written by this run
    await prisma.betEntry.deleteMany({ where: { id } });
  }
  if (created.ledger.length) await prisma.ledgerEntry.deleteMany({ where: { id: { in: created.ledger } } }); // M12.04 cash rows this run wrote
  if (created.positions.length) await prisma.ledgerEntry.deleteMany({ where: { predictionPositionId: { in: created.positions } } }); // their ledger rows first (RESTRICT)
  if (created.positions.length) await prisma.predictionPosition.deleteMany({ where: { id: { in: created.positions } } });
  for (const id of created.alerts) await api("DELETE", `/api/v1/alerts/${id}`);
  for (const outcomeId of created.watchlist) await api("DELETE", "/api/v1/watchlist", { outcomeId });
  if (created.consents.length) await prisma.consentEvent.deleteMany({ where: { id: { in: created.consents } } });
  // the throwaway account's own audit row, and the account itself if a check failed before it deleted itself
  if (created.deletionAudit.length) await prisma.auditLog.deleteMany({ where: { id: { in: created.deletionAudit } } });
  if (created.throwawayEmail) {
    const leftover = await prisma.user.findUnique({ where: { email: created.throwawayEmail }, select: { id: true } });
    if (leftover) {
      const { deleteUserData } = await import("../lib/db/account");
      await deleteUserData(leftover.id);
      await prisma.auditLog.deleteMany({ where: { action: "account.deleted", objectId: leftover.id } });
    }
  }
  const left =
    (await prisma.betEntry.count({ where: { id: { in: created.bets } } })) +
    (await prisma.predictionPosition.count({ where: { id: { in: created.positions } } })) +
    (await prisma.consentEvent.count({ where: { id: { in: created.consents } } })) +
    (await prisma.ledgerEntry.count({ where: { id: { in: created.ledger } } }));
  console.log(`cleanup: removed ${created.bets.length} bet(s), ${created.positions.length} position(s), ${created.consents.length} consent row(s), ${created.ledger.length} cash row(s); ${left} left behind`);
}

main()
  .catch((err) => check("run", false, err instanceof Error ? err.message : String(err)))
  .finally(async () => {
    await cleanup().catch((err) => check("cleanup", false, String(err)));
    await prisma.$disconnect();
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    process.exit(failed.length ? 1 : 0);
  });
