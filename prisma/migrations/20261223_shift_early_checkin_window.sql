-- Configurable per-shift early check-in window (default 60 minutes before shift startTime).
-- Idempotent migration safe for Supabase SQL Editor (postgres role) or prisma db push.

ALTER TABLE "Shift"
  ADD COLUMN IF NOT EXISTS "earlyCheckInMinutes" INTEGER NOT NULL DEFAULT 60;
