-- Responsible gambling stage C (audit M15.02): self-set limits and their event record. Additive only.
-- CreateTable
CREATE TABLE "rg_limits" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(12,2),
    "pendingAmount" DECIMAL(12,2),
    "pendingRemove" BOOLEAN NOT NULL DEFAULT false,
    "pendingEffectiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rg_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rg_limit_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "limitAmount" DECIMAL(12,2) NOT NULL,
    "observedAmount" DECIMAL(12,2) NOT NULL,
    "trigger" TEXT NOT NULL,
    "refId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rg_limit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rg_limits_userId_kind_period_key" ON "rg_limits"("userId", "kind", "period");

-- CreateIndex
CREATE INDEX "rg_limit_events_userId_createdAt_idx" ON "rg_limit_events"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "rg_limits" ADD CONSTRAINT "rg_limits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rg_limit_events" ADD CONSTRAINT "rg_limit_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

