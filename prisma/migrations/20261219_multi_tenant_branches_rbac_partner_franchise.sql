-- Phase 1-4 Multi-Tenant, Branches, 2D RBAC, Partner Reseller Licensing & Franchise Network
-- Idempotent migration safe for Supabase SQL Editor (postgres role) or prisma migrate deploy.
-- Preserves existing Organization rows, S3 WORM AuditOutbox, and AuditLog immutability triggers.

-- 1. Organization licensing & partner hierarchy metadata
ALTER TABLE "Organization"
  ADD COLUMN IF NOT EXISTS "tenantType" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS "planCode" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS "maxEmployees" INTEGER NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS "licenseStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "licenseExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "parentPartnerOrgId" TEXT,
  ADD COLUMN IF NOT EXISTS "partnerLicenseId" TEXT;

CREATE INDEX IF NOT EXISTS "Organization_parentPartnerOrgId_idx" ON "Organization"("parentPartnerOrgId");
CREATE INDEX IF NOT EXISTS "Organization_partnerLicenseId_idx" ON "Organization"("partnerLicenseId");
CREATE INDEX IF NOT EXISTS "Organization_tenantType_licenseStatus_idx" ON "Organization"("tenantType", "licenseStatus");

-- 2. Branch table (Phase 1)
CREATE TABLE IF NOT EXISTS "Branch" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "address" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Branch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Branch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "Branch_organizationId_code_key" ON "Branch"("organizationId", "code");
CREATE INDEX IF NOT EXISTS "Branch_organizationId_isActive_idx" ON "Branch"("organizationId", "isActive");

-- Nullable branchId on operational models for backward compatibility
ALTER TABLE "EmployeeProfile" ADD COLUMN IF NOT EXISTS "branchId" TEXT;
ALTER TABLE "OfficeConfig" ADD COLUMN IF NOT EXISTS "branchId" TEXT;
ALTER TABLE "QRChallenge" ADD COLUMN IF NOT EXISTS "branchId" TEXT;
ALTER TABLE "AttendanceRecord" ADD COLUMN IF NOT EXISTS "branchId" TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeProfile_branchId_fkey') THEN
    ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OfficeConfig_branchId_fkey') THEN
    ALTER TABLE "OfficeConfig" ADD CONSTRAINT "OfficeConfig_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'QRChallenge_branchId_fkey') THEN
    ALTER TABLE "QRChallenge" ADD CONSTRAINT "QRChallenge_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceRecord_branchId_fkey') THEN
    ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "EmployeeProfile_organizationId_branchId_idx" ON "EmployeeProfile"("organizationId", "branchId");
CREATE INDEX IF NOT EXISTS "OfficeConfig_organizationId_branchId_idx" ON "OfficeConfig"("organizationId", "branchId");
CREATE INDEX IF NOT EXISTS "QRChallenge_organizationId_branchId_idx" ON "QRChallenge"("organizationId", "branchId");
CREATE INDEX IF NOT EXISTS "AttendanceRecord_organizationId_branchId_shiftDate_idx" ON "AttendanceRecord"("organizationId", "branchId", "shiftDate");

-- 3. 2D RBAC Delegated Admin Assignments (Phase 2)
CREATE TABLE IF NOT EXISTS "AdminRoleAssignment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "scopeType" TEXT NOT NULL DEFAULT 'SINGLE_BRANCH',
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "assignedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminRoleAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminRoleAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AdminRoleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AdminRoleAssignment_organizationId_userId_key" ON "AdminRoleAssignment"("organizationId", "userId");
CREATE INDEX IF NOT EXISTS "AdminRoleAssignment_userId_status_idx" ON "AdminRoleAssignment"("userId", "status");
CREATE INDEX IF NOT EXISTS "AdminRoleAssignment_organizationId_role_status_idx" ON "AdminRoleAssignment"("organizationId", "role", "status");

CREATE TABLE IF NOT EXISTS "AdminBranchScope" (
  "id" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminBranchScope_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminBranchScope_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "AdminRoleAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AdminBranchScope_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AdminBranchScope_assignmentId_branchId_key" ON "AdminBranchScope"("assignmentId", "branchId");
CREATE INDEX IF NOT EXISTS "AdminBranchScope_branchId_idx" ON "AdminBranchScope"("branchId");

-- 4. Partner Reseller Licensing (Phase 3)
CREATE TABLE IF NOT EXISTS "PartnerLicense" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT,
  "activationCodeHash" TEXT NOT NULL,
  "codePrefix" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING_ACTIVATION',
  "maxSubTenants" INTEGER NOT NULL DEFAULT 10,
  "usedSubTenants" INTEGER NOT NULL DEFAULT 0,
  "maxSeatPool" INTEGER NOT NULL DEFAULT 250,
  "allocatedSeats" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartnerLicense_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PartnerLicense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartnerLicense_activationCodeHash_key" ON "PartnerLicense"("activationCodeHash");
CREATE INDEX IF NOT EXISTS "PartnerLicense_organizationId_status_idx" ON "PartnerLicense"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "PartnerLicense_status_expiresAt_idx" ON "PartnerLicense"("status", "expiresAt");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Organization_parentPartnerOrgId_fkey') THEN
    ALTER TABLE "Organization" ADD CONSTRAINT "Organization_parentPartnerOrgId_fkey" FOREIGN KEY ("parentPartnerOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Organization_partnerLicenseId_fkey') THEN
    ALTER TABLE "Organization" ADD CONSTRAINT "Organization_partnerLicenseId_fkey" FOREIGN KEY ("partnerLicenseId") REFERENCES "PartnerLicense"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "TenantLicenseKey" (
  "id" TEXT NOT NULL,
  "issuerOrgId" TEXT,
  "partnerLicenseId" TEXT,
  "keyHash" TEXT NOT NULL,
  "keyPrefix" TEXT NOT NULL,
  "label" TEXT,
  "targetTenantType" TEXT NOT NULL DEFAULT 'STANDARD',
  "planCode" TEXT NOT NULL DEFAULT 'STANDARD',
  "maxEmployees" INTEGER NOT NULL DEFAULT 25,
  "partnerMaxSubTenants" INTEGER,
  "partnerMaxSeatPool" INTEGER,
  "durationDays" INTEGER NOT NULL DEFAULT 365,
  "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
  "redeemedByOrgId" TEXT,
  "redeemedByEmail" TEXT,
  "redeemedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TenantLicenseKey_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantLicenseKey_issuerOrgId_fkey" FOREIGN KEY ("issuerOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "TenantLicenseKey_partnerLicenseId_fkey" FOREIGN KEY ("partnerLicenseId") REFERENCES "PartnerLicense"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TenantLicenseKey_redeemedByOrgId_fkey" FOREIGN KEY ("redeemedByOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Safe additive alterations if TenantLicenseKey already existed from an earlier draft
ALTER TABLE "TenantLicenseKey"
  ADD COLUMN IF NOT EXISTS "issuerOrgId" TEXT,
  ADD COLUMN IF NOT EXISTS "targetTenantType" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS "partnerMaxSubTenants" INTEGER,
  ADD COLUMN IF NOT EXISTS "partnerMaxSeatPool" INTEGER;
ALTER TABLE "TenantLicenseKey" ALTER COLUMN "partnerLicenseId" DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "TenantLicenseKey_keyHash_key" ON "TenantLicenseKey"("keyHash");
CREATE INDEX IF NOT EXISTS "TenantLicenseKey_issuerOrgId_status_idx" ON "TenantLicenseKey"("issuerOrgId", "status");
CREATE INDEX IF NOT EXISTS "TenantLicenseKey_partnerLicenseId_status_idx" ON "TenantLicenseKey"("partnerLicenseId", "status");
CREATE INDEX IF NOT EXISTS "TenantLicenseKey_redeemedByOrgId_idx" ON "TenantLicenseKey"("redeemedByOrgId");

-- 5. Franchise Network (Phase 4)
CREATE TABLE IF NOT EXISTS "FranchiseNetwork" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "ownerOrgId" TEXT NOT NULL,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FranchiseNetwork_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FranchiseNetwork_ownerOrgId_fkey" FOREIGN KEY ("ownerOrgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "FranchiseNetwork_code_key" ON "FranchiseNetwork"("code");
CREATE INDEX IF NOT EXISTS "FranchiseNetwork_ownerOrgId_idx" ON "FranchiseNetwork"("ownerOrgId");

CREATE TABLE IF NOT EXISTS "FranchiseMembership" (
  "id" TEXT NOT NULL,
  "networkId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "shareAggregateMetrics" BOOLEAN NOT NULL DEFAULT true,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FranchiseMembership_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FranchiseMembership_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "FranchiseNetwork"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "FranchiseMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "FranchiseMembership_networkId_organizationId_key" ON "FranchiseMembership"("networkId", "organizationId");
CREATE INDEX IF NOT EXISTS "FranchiseMembership_organizationId_status_idx" ON "FranchiseMembership"("organizationId", "status");

-- 6. Per-tenant AuditLog hash chain isolation (drops global unique sequenceNumber)
DROP INDEX IF EXISTS "AuditLog_sequenceNumber_key";
CREATE UNIQUE INDEX IF NOT EXISTS "AuditLog_organizationId_sequenceNumber_key" ON "AuditLog"("organizationId", "sequenceNumber");
CREATE INDEX IF NOT EXISTS "AuditLog_organizationId_sequenceNumber_idx" ON "AuditLog"("organizationId", "sequenceNumber" DESC);
