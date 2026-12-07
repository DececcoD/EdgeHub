-- Responsible gambling stage D (audit M15.04): breaks and carried-over self-exclusions. New tables only.
-- CreateTable
CREATE TABLE "rg_breaks" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rg_breaks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rg_excluded_emails" (
    "emailHash" TEXT NOT NULL,
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rg_excluded_emails_pkey" PRIMARY KEY ("emailHash")
);

-- CreateIndex
CREATE INDEX "rg_breaks_userId_startsAt_idx" ON "rg_breaks"("userId", "startsAt");

-- AddForeignKey
ALTER TABLE "rg_breaks" ADD CONSTRAINT "rg_breaks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

