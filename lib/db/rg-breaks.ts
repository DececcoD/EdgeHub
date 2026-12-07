/** Postgres breaks and carried-over exclusions (responsible-gambling stage D, audit M15.04). */
import { prisma } from "./prisma";
import type { BreakKind, BreakRow } from "../rg/breaks";

export async function listBreaks(userId: string): Promise<(BreakRow & { id: string; createdAt: string })[]> {
  const rows = await prisma.rgBreak.findMany({ where: { userId }, orderBy: { startsAt: "asc" } });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as BreakKind,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString()
  }));
}

export async function addBreak(userId: string, row: BreakRow): Promise<void> {
  await prisma.rgBreak.create({ data: { userId, kind: row.kind, startsAt: new Date(row.startsAt), endsAt: row.endsAt ? new Date(row.endsAt) : null } });
}

export async function getExcludedEmail(hash: string): Promise<{ endsAt: string | null } | null> {
  const row = await prisma.rgExcludedEmail.findUnique({ where: { emailHash: hash } });
  return row ? { endsAt: row.endsAt?.toISOString() ?? null } : null;
}

/** Keeps whichever exclusion lasts longer if the hash is already there. */
export async function saveExcludedEmail(hash: string, endsAt: string | null): Promise<void> {
  const existing = await prisma.rgExcludedEmail.findUnique({ where: { emailHash: hash } });
  if (existing && (existing.endsAt === null || (endsAt !== null && existing.endsAt.toISOString() >= endsAt))) return;
  await prisma.rgExcludedEmail.upsert({
    where: { emailHash: hash },
    create: { emailHash: hash, endsAt: endsAt ? new Date(endsAt) : null },
    update: { endsAt: endsAt ? new Date(endsAt) : null }
  });
}
