-- CreateTable
CREATE TABLE "live_game_states" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "statusName" TEXT,
    "statusDetail" TEXT,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "period" INTEGER,
    "clock" TEXT,
    "homeScore" INTEGER,
    "awayScore" INTEGER,
    "venueName" TEXT,
    "leaders" JSONB,
    "resultDiscrepancy" BOOLEAN NOT NULL DEFAULT false,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_game_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_game_states_eventId_key" ON "live_game_states"("eventId");

-- CreateIndex
CREATE INDEX "live_game_states_providerId_providerEventId_idx" ON "live_game_states"("providerId", "providerEventId");

-- AddForeignKey
ALTER TABLE "live_game_states" ADD CONSTRAINT "live_game_states_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_game_states" ADD CONSTRAINT "live_game_states_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
