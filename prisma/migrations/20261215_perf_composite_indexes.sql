-- High-ROI composite indexes for AiraPay hot-path queries.
-- Run once in Supabase SQL Editor (postgres role) or via prisma migrate deploy with superuser DIRECT_URL.

CREATE INDEX IF NOT EXISTS "DeviceRegistration_deviceFingerprint_isActive_idx"
  ON "DeviceRegistration"("deviceFingerprint", "isActive");

CREATE INDEX IF NOT EXISTS "QRChallenge_organizationId_isActive_expiresAt_idx"
  ON "QRChallenge"("organizationId", "isActive", "expiresAt");

CREATE INDEX IF NOT EXISTS "AttendanceRecord_employeeId_status_checkOutTime_idx"
  ON "AttendanceRecord"("employeeId", "status", "checkOutTime" DESC);

CREATE INDEX IF NOT EXISTS "AuditLog_organizationId_timestamp_idx"
  ON "AuditLog"("organizationId", "timestamp" DESC);

CREATE INDEX IF NOT EXISTS "OfficeConfig_organizationId_updatedAt_idx"
  ON "OfficeConfig"("organizationId", "updatedAt" DESC);
