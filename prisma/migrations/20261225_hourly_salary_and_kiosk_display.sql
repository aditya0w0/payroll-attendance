-- Hourly salary support on EmployeeProfile + revocable KioskDisplayToken table for standalone QR displays.
-- Idempotent migration safe for Supabase SQL Editor (postgres role) or prisma db push.

ALTER TABLE "EmployeeProfile"
  ADD COLUMN IF NOT EXISTS "salaryType" TEXT NOT NULL DEFAULT 'DAILY',
  ADD COLUMN IF NOT EXISTS "hourlyRate" INTEGER;

CREATE TABLE IF NOT EXISTS "KioskDisplayToken" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT,
  "label" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "codePrefix" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastSeenAt" TIMESTAMP(3),
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "KioskDisplayToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KioskDisplayToken_tokenHash_key"
  ON "KioskDisplayToken"("tokenHash");

CREATE INDEX IF NOT EXISTS "KioskDisplayToken_organizationId_isActive_idx"
  ON "KioskDisplayToken"("organizationId", "isActive");

CREATE INDEX IF NOT EXISTS "KioskDisplayToken_branchId_idx"
  ON "KioskDisplayToken"("branchId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'KioskDisplayToken_organizationId_fkey'
  ) THEN
    ALTER TABLE "KioskDisplayToken"
      ADD CONSTRAINT "KioskDisplayToken_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'KioskDisplayToken_branchId_fkey'
  ) THEN
    ALTER TABLE "KioskDisplayToken"
      ADD CONSTRAINT "KioskDisplayToken_branchId_fkey"
      FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "KioskDisplayToken" ENABLE ROW LEVEL SECURITY;
