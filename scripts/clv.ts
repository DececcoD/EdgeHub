/**
 * Closing-line capture for every user's tracked bets (rules: lib/clv/capture.ts).
 *   npm run clv -- capture             check bets whose game started 15+ minutes ago and haven't been checked
 *   npm run clv -- capture --recheck   also re-examine bets marked unavailable (e.g. after loading older snapshots)
 * Uses DATABASE_URL (real data). Captured and user-entered closing prices are never changed.
 */
import "dotenv/config";
import { captureClosingLines } from "../lib/db/clv";
import { prisma } from "../lib/db/prisma";

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  if (command !== "capture") {
    console.log("Usage: npm run clv -- capture [--recheck]");
    process.exitCode = 2;
    return;
  }
  const r = await captureClosingLines({ recheck: flags.includes("--recheck") });
  console.log(`Checked ${r.checked} bet(s): ${r.captured} closing price(s) captured, ${r.unavailable} unavailable (reason recorded on each).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
