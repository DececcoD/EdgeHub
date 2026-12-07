/**
 * Coverage (responsible-gambling stage B, audit M15.03): every table that
 * holds a user's rows - directly, or through a parent row of theirs - is
 * both exported and deleted. Reads prisma/schema.prisma and lib/db/account.ts
 * as text, so a new user-linked model fails this test until it is handled.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DETACHED_TABLES, USER_DATA_TABLES } from "../db/account";

const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
const source = readFileSync(join(process.cwd(), "lib/db/account.ts"), "utf8");

/** model -> the models its own foreign keys point at */
const parents = new Map<string, string[]>();
for (const [, name, body] of schema.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g)) {
  const refs = [...body!.matchAll(/^\s*\w+\s+(\w+)\??\s+@relation\([^)]*fields:/gm)].map((m) => m[1]!);
  parents.set(name!, refs);
}

/** User plus every model with a foreign key into an already user-owned model, to a fixed point. */
function userOwnedModels(): Set<string> {
  const owned = new Set(["User"]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [model, refs] of parents) {
      if (!owned.has(model) && refs.some((r) => owned.has(r))) {
        owned.add(model);
        grew = true;
      }
    }
  }
  return owned;
}

const accessor = (model: string) => model[0]!.toLowerCase() + model.slice(1);

describe("coverage: user data is exported and deleted", () => {
  const owned = userOwnedModels();

  it("parses the schema (guards against checking nothing)", () => {
    expect(parents.size).toBeGreaterThan(40);
    expect(owned).toContain("BetSettlement"); // through BetEntry
    expect(owned).toContain("WatchlistItem"); // through Watchlist
    expect(owned).not.toContain("OddsSnapshot"); // market data, not the user's
  });

  it("every user-owned model is listed for deletion or detachment", () => {
    const listed = new Set<string>([...USER_DATA_TABLES, ...DETACHED_TABLES]);
    expect([...owned].filter((m) => !listed.has(m)).sort()).toEqual([]);
  });

  it("deleteUserData removes every listed table, and exportUserData reads every one", () => {
    const del = source.slice(source.indexOf("export async function deleteUserData"));
    const exp = source.slice(source.indexOf("export async function exportUserData"), source.indexOf("export type DeletionCounts"));
    const notDeleted = USER_DATA_TABLES.filter((m) => !new RegExp(`tx\.${accessor(m)}\.deleteMany`).test(del));
    // bets, positions and alerts are read through lib/db/user-activity.ts so notes come back decrypted
    const viaActivity: Record<string, string> = { BetEntry: "listBets(", PredictionPosition: "listPredictionPositions(", Alert: "listAlerts(" };
    const notExported = USER_DATA_TABLES.filter((m) => {
      if (viaActivity[m]) return !exp.includes(viaActivity[m]!);
      if (m === "AnalysisEvidence" || m === "AnalysisOutput") return !/include: \{ evidence: true, outputs: true \}/.test(exp);
      if (m === "WatchlistItem") return !/include: \{ items:/.test(exp);
      return !new RegExp(`prisma\.${accessor(m)}\.find`).test(exp);
    });
    expect({ notDeleted, notExported }).toEqual({ notDeleted: [], notExported: [] });
    expect(del).toMatch(/tx\.auditLog\.updateMany\(\{ where: \{ actorId: userId \}, data: \{ actorId: null \} \}\)/);
  });
});
