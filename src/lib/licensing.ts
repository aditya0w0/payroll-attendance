import crypto from "crypto";
import { prisma } from "./db";
import { generateJoinCode } from "./tenant";
import { ensureDefaultBranch } from "./branches";
import { recordTransactionalAuditLog } from "./audit";

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function randomSegment(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeLicenseCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export function hashLicenseCode(raw: string): string {
  return crypto.createHash("sha256").update(normalizeLicenseCode(raw)).digest("hex");
}

export function generateTenantLicenseKeyCode(): { raw: string; hash: string; prefix: string } {
  const s1 = randomSegment(4);
  const s2 = randomSegment(4);
  const s3 = randomSegment(4);
  const raw = `AIRA-${s1}-${s2}-${s3}`;
  return {
    raw,
    hash: hashLicenseCode(raw),
    prefix: `AIRA-${s1}-••••`,
  };
}

export function generatePartnerActivationCode(): { raw: string; hash: string; prefix: string } {
  const s1 = randomSegment(4);
  const s2 = randomSegment(4);
  const s3 = randomSegment(4);
  const raw = `PART-${s1}-${s2}-${s3}`;
  return {
    raw,
    hash: hashLicenseCode(raw),
    prefix: `PART-${s1}-••••`,
  };
}

function slugifyOrgName(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${base || "workspace"}-${crypto.randomBytes(3).toString("hex")}`;
}

export class LicenseError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Atomically activates a Partner License code for an organization owner (optional upgrade path).
 */
export async function activatePartnerLicenseAtomic(params: {
  organizationId: string;
  actorUserId: string;
  actorName: string;
  activationCode: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const normalized = normalizeLicenseCode(params.activationCode);
  if (normalized.length < 8) {
    throw new LicenseError("Invalid Partner License code format", 400);
  }
  const codeHash = hashLicenseCode(normalized);

  return prisma.$transaction(async (tx) => {
    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partner_activate:${codeHash}`}))`;
    }

    const license = await tx.partnerLicense.findUnique({
      where: { activationCodeHash: codeHash },
    });

    if (!license) {
      throw new LicenseError("Partner License code not found", 404);
    }

    if (license.status === "REVOKED" || license.status === "SUSPENDED") {
      throw new LicenseError(`Partner License is ${license.status.toLowerCase()}`, 403);
    }

    if (license.expiresAt && license.expiresAt.getTime() < Date.now()) {
      throw new LicenseError("Partner License has expired", 403);
    }

    if (license.organizationId && license.organizationId !== params.organizationId) {
      throw new LicenseError("Partner License is already activated by another workspace", 409);
    }

    if (license.status === "ACTIVE" && license.organizationId === params.organizationId) {
      return license;
    }

    const now = new Date();
    const claimed = await tx.partnerLicense.updateMany({
      where: {
        id: license.id,
        status: "PENDING_ACTIVATION",
        organizationId: null,
      },
      data: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        activatedAt: now,
      },
    });

    if (claimed.count !== 1) {
      throw new LicenseError("Partner License was already claimed concurrently", 409);
    }

    await tx.organization.update({
      where: { id: params.organizationId },
      data: {
        tenantType: "PARTNER",
        licenseStatus: "ACTIVE",
      },
    });

    await recordTransactionalAuditLog(tx, {
      organizationId: params.organizationId,
      actorId: params.actorUserId,
      actorRole: "OWNER",
      actorName: params.actorName,
      action: "PARTNER_LICENSE_ACTIVATED",
      targetEntity: "PARTNER_LICENSE",
      targetId: license.id,
      newValues: {
        codePrefix: license.codePrefix,
        maxSubTenants: license.maxSubTenants,
        maxSeatPool: license.maxSeatPool,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return tx.partnerLicense.findUniqueOrThrow({ where: { id: license.id } });
  });
}

/**
 * Unified atomic redemption service used by ALL 3 activation flows:
 *  1) AiraPay Admin Desktop Google activation (`/api/auth/auth0/activate`)
 *  2) Web self-service redemption (`/api/auth/activate-license`)
 *  3) Direct sub-tenant provisioning from Desktop Key License tab (`/api/owner/partner/sub-tenants`)
 *
 * Supports BOTH:
 *  - Keys issued directly by Platform Owner (Buyer — unlimited quota, can mint STANDARD or PARTNER workspaces)
 *  - Keys issued by a Partner Reseller (bounded by PartnerLicense sub-tenant + seat pool quota, STANDARD only)
 */
export async function redeemTenantLicenseKeyAtomic(params: {
  licenseKey: string;
  businessName: string;
  ownerEmail: string;
  ownerName?: string;
  passwordHash?: string;
  timezone?: string;
  mode: "SELF_SERVICE" | "PARTNER_PROVISIONED" | "DESKTOP_GOOGLE";
  expectedIssuerOrgId?: string;
  expectedPartnerLicenseId?: string | null;
  actorUserId?: string | null;
  actorName?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const normalized = normalizeLicenseCode(params.licenseKey);
  if (normalized.length < 8) {
    throw new LicenseError("Invalid license key format", 400);
  }
  const keyHash = hashLicenseCode(normalized);
  const email = params.ownerEmail.trim().toLowerCase();
  const businessName = params.businessName.trim();
  if (!email.includes("@")) {
    throw new LicenseError("Valid owner email is required", 400);
  }
  if (businessName.length < 2) {
    throw new LicenseError("Business name must be at least 2 characters", 400);
  }

  return prisma.$transaction(async (tx) => {
    const lookupKey = await tx.tenantLicenseKey.findUnique({
      where: { keyHash },
      include: { partnerLicense: true },
    });

    if (!lookupKey) {
      throw new LicenseError("License key not found", 404);
    }

    if (
      params.expectedIssuerOrgId &&
      lookupKey.issuerOrgId &&
      lookupKey.issuerOrgId !== params.expectedIssuerOrgId
    ) {
      throw new LicenseError("License key does not belong to your account", 403);
    }
    if (
      params.expectedPartnerLicenseId &&
      lookupKey.partnerLicenseId !== params.expectedPartnerLicenseId
    ) {
      throw new LicenseError("License key does not belong to your partner account", 403);
    }

    if (typeof tx.$executeRaw === "function") {
      const lockScope = lookupKey.partnerLicenseId
        ? `partner_quota:${lookupKey.partnerLicenseId}`
        : `issuer_quota:${lookupKey.issuerOrgId ?? "platform"}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockScope}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`license_key:${lookupKey.id}`}))`;
    }

    const key = await tx.tenantLicenseKey.findUnique({
      where: { id: lookupKey.id },
      include: { partnerLicense: true },
    });

    if (!key) throw new LicenseError("License key not found", 404);
    if (key.status !== "AVAILABLE") {
      throw new LicenseError(`License key is ${key.status.toLowerCase()}`, 409);
    }
    if (key.expiresAt && key.expiresAt.getTime() < Date.now()) {
      throw new LicenseError("License key has expired", 403);
    }

    const partner = key.partnerLicense;
    const isPartnerIssued = Boolean(key.partnerLicenseId);
    let parentOrgId: string | null = key.issuerOrgId ?? null;

    if (isPartnerIssued) {
      if (!partner || partner.status !== "ACTIVE" || !partner.organizationId) {
        throw new LicenseError("Issuing partner license is not active", 403);
      }
      if (partner.expiresAt && partner.expiresAt.getTime() < Date.now()) {
        throw new LicenseError("Issuing partner license has expired", 403);
      }
      if (partner.usedSubTenants + 1 > partner.maxSubTenants) {
        throw new LicenseError("Partner sub-tenant quota reached", 409);
      }
      if (partner.allocatedSeats + key.maxEmployees > partner.maxSeatPool) {
        throw new LicenseError("Partner seat pool quota exceeded", 409);
      }
      parentOrgId = partner.organizationId;
    }

    const existingUser = await tx.user.findUnique({
      where: { email },
      select: { id: true, email: true, username: true, role: true, organizationId: true },
    });

    const isSovereignHandoverKey = !isPartnerIssued && key.targetTenantType === "PLATFORM_OWNER";

    if (existingUser) {
      // Allow an existing OWNER to seamlessly upgrade their workspace via a sovereign Master Owner handover key
      if (isSovereignHandoverKey && existingUser.role === "OWNER" && existingUser.organizationId) {
        const nowUpgrade = new Date();
        const claimUpgrade = await tx.tenantLicenseKey.updateMany({
          where: { id: key.id, status: "AVAILABLE" },
          data: {
            status: "REDEEMED",
            redeemedByEmail: email,
            redeemedByOrgId: existingUser.organizationId,
            redeemedAt: nowUpgrade,
          },
        });
        if (claimUpgrade.count !== 1) {
          throw new LicenseError("License key has already been redeemed", 409);
        }

        const upgradedOrg = await tx.organization.update({
          where: { id: existingUser.organizationId },
          data: {
            tenantType: "PLATFORM_OWNER",
            planCode: "ENTERPRISE",
            maxEmployees: 0,
            licenseStatus: "ACTIVE",
            licenseExpiresAt: null,
            parentPartnerOrgId: null,
            partnerLicenseId: null,
          },
        });

        const defaultBranch = await ensureDefaultBranch(tx, upgradedOrg.id, "Kantor Utama");

        await recordTransactionalAuditLog(tx, {
          organizationId: upgradedOrg.id,
          actorId: existingUser.id,
          actorRole: "OWNER",
          actorName: params.ownerName || existingUser.username,
          action: "PLATFORM_OWNER_HANDOVER_UPGRADED",
          targetEntity: "ORGANIZATION",
          targetId: upgradedOrg.id,
          newValues: {
            keyPrefix: key.keyPrefix,
            tenantType: "PLATFORM_OWNER",
            planCode: "ENTERPRISE",
            maxEmployees: 0,
            mode: params.mode,
          },
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });

        return {
          organization: {
            id: upgradedOrg.id,
            name: upgradedOrg.name,
            slug: upgradedOrg.slug,
            joinCode: upgradedOrg.joinCode,
            tenantType: upgradedOrg.tenantType,
            planCode: upgradedOrg.planCode,
            maxEmployees: upgradedOrg.maxEmployees,
            licenseStatus: upgradedOrg.licenseStatus,
            licenseExpiresAt: upgradedOrg.licenseExpiresAt,
          },
          owner: {
            id: existingUser.id,
            email: existingUser.email,
            username: existingUser.username,
            role: existingUser.role,
            organizationId: upgradedOrg.id,
          },
          defaultBranch: {
            id: defaultBranch.id,
            name: defaultBranch.name,
            code: defaultBranch.code,
          },
          keyPrefix: key.keyPrefix,
        };
      }

      throw new LicenseError("An account with this email already exists", 409);
    }

    const now = new Date();
    const claimResult = await tx.tenantLicenseKey.updateMany({
      where: {
        id: key.id,
        status: "AVAILABLE",
      },
      data: {
        status: "REDEEMED",
        redeemedByEmail: email,
        redeemedAt: now,
      },
    });
    if (claimResult.count !== 1) {
      throw new LicenseError("License key has already been redeemed", 409);
    }

    if (isPartnerIssued && partner) {
      const quotaUpdate = await tx.partnerLicense.updateMany({
        where: {
          id: partner.id,
          status: "ACTIVE",
          usedSubTenants: { lt: partner.maxSubTenants },
          allocatedSeats: { lte: partner.maxSeatPool - key.maxEmployees },
        },
        data: {
          usedSubTenants: { increment: 1 },
          allocatedSeats: { increment: key.maxEmployees },
        },
      });
      if (quotaUpdate.count !== 1) {
        throw new LicenseError("Partner quota limit reached concurrently", 409);
      }
    }

    // Only Platform-Owner-issued keys (partnerLicenseId == null) may create PARTNER or PLATFORM_OWNER workspaces
    const targetTenantType: "STANDARD" | "PARTNER" | "PLATFORM_OWNER" =
      !isPartnerIssued && key.targetTenantType === "PLATFORM_OWNER"
        ? "PLATFORM_OWNER"
        : !isPartnerIssued && key.targetTenantType === "PARTNER"
          ? "PARTNER"
          : "STANDARD";

    const isSovereignOwner = targetTenantType === "PLATFORM_OWNER";
    const licenseExpiresAt =
      !isSovereignOwner && key.durationDays > 0
        ? new Date(now.getTime() + key.durationDays * 24 * 60 * 60 * 1000)
        : null; // Lifetime for PLATFORM_OWNER or durationDays === 0

    const org = await tx.organization.create({
      data: {
        name: businessName,
        slug: slugifyOrgName(businessName),
        joinCode: generateJoinCode(businessName),
        timezone: params.timezone || "Asia/Jakarta",
        tenantType: targetTenantType,
        planCode: isSovereignOwner ? "ENTERPRISE" : key.planCode,
        maxEmployees: isSovereignOwner ? 0 : key.maxEmployees,
        licenseStatus: "ACTIVE",
        licenseExpiresAt,
        // Sovereign Master Owner handover workspace is independent (cannot be suspended by anyone)
        parentPartnerOrgId: isSovereignOwner ? null : parentOrgId,
        partnerLicenseId: isSovereignOwner ? null : (key.partnerLicenseId ?? null),
      },
    });

    // If this key grants Reseller/Partner rights, automatically activate their PartnerLicense!
    if (targetTenantType === "PARTNER") {
      const pCode = generatePartnerActivationCode();
      await tx.partnerLicense.create({
        data: {
          organizationId: org.id,
          activationCodeHash: pCode.hash,
          codePrefix: pCode.prefix,
          status: "ACTIVE",
          maxSubTenants: Math.max(1, key.partnerMaxSubTenants ?? 10),
          maxSeatPool: Math.max(1, key.partnerMaxSeatPool ?? 250),
          expiresAt: licenseExpiresAt,
          activatedAt: now,
          notes: key.label || `Reseller provisioned from ${key.keyPrefix}`,
        },
      });
    }

    await tx.tenantLicenseKey.update({
      where: { id: key.id },
      data: { redeemedByOrgId: org.id },
    });

    const baseUsername = email
      .split("@")[0]
      .replace(/[^a-z0-9_]/gi, "_")
      .toLowerCase()
      .slice(0, 20);
    const username = `${baseUsername || "owner"}_${crypto.randomBytes(3).toString("hex")}`;

    const ownerUser = await tx.user.create({
      data: {
        organizationId: org.id,
        email,
        username,
        passwordHash:
          params.passwordHash || "$2a$10$auth0.google.only.placeholder.hash.000000000000000000",
        role: "OWNER",
        status: "ACTIVE",
      },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        organizationId: true,
      },
    });

    const defaultBranch = await ensureDefaultBranch(tx, org.id, "Kantor Utama");

    const defaultPolicy = await tx.deductionPolicy.create({
      data: {
        organizationId: org.id,
        name: "Potongan Per Menit",
        mode: "PER_MINUTE",
        rate: 500,
        hourlyRounding: "EXACT",
        gracePeriodMinutes: 10,
        maxDeductionPercent: 100,
      },
    });

    await tx.shift.create({
      data: {
        organizationId: org.id,
        name: "Shift Reguler",
        startTime: "08:00",
        endTime: "17:00",
        isOvernight: false,
        gracePeriodMinutes: 10,
        applicableDays: "1,2,3,4,5",
        deductionPolicyId: defaultPolicy.id,
      },
    });

    await tx.officeConfig.create({
      data: {
        organizationId: org.id,
        branchId: defaultBranch.id,
        officeName: businessName,
        latitude: 0,
        longitude: 0,
        radiusMeters: 50,
        officePublicIp: null,
        enforceWifiIp: false,
        enforceGeofence: true,
        maxGpsAccuracy: 80,
      },
    });

    if (parentOrgId) {
      await recordTransactionalAuditLog(tx, {
        organizationId: parentOrgId,
        actorId: params.actorUserId ?? null,
        actorRole: params.mode === "PARTNER_PROVISIONED" ? "OWNER" : "SYSTEM",
        actorName:
          params.actorName ||
          (params.mode === "PARTNER_PROVISIONED" ? "Issuer" : "Self-Service"),
        action:
          params.mode === "PARTNER_PROVISIONED"
            ? "PARTNER_SUB_TENANT_PROVISIONED"
            : "LICENSE_KEY_REDEEMED",
        targetEntity: "TENANT_LICENSE_KEY",
        targetId: key.id,
        newValues: {
          keyPrefix: key.keyPrefix,
          subTenantOrgId: org.id,
          targetTenantType,
          planCode: key.planCode,
          maxEmployees: key.maxEmployees,
          mode: params.mode,
        },
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
    }

    await recordTransactionalAuditLog(tx, {
      organizationId: org.id,
      actorId: ownerUser.id,
      actorRole: "OWNER",
      actorName: params.ownerName || ownerUser.username,
      action: "TENANT_PROVISIONED_FROM_LICENSE",
      targetEntity: "ORGANIZATION",
      targetId: org.id,
      newValues: {
        targetTenantType,
        planCode: key.planCode,
        maxEmployees: key.maxEmployees,
        licenseExpiresAt: licenseExpiresAt?.toISOString() ?? "LIFETIME",
        mode: params.mode,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return {
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        joinCode: org.joinCode,
        tenantType: org.tenantType,
        planCode: org.planCode,
        maxEmployees: org.maxEmployees,
        licenseStatus: org.licenseStatus,
        licenseExpiresAt: org.licenseExpiresAt,
      },
      owner: ownerUser,
      defaultBranch: {
        id: defaultBranch.id,
        name: defaultBranch.name,
        code: defaultBranch.code,
      },
      keyPrefix: key.keyPrefix,
    };
  });
}

/**
 * Allows an already-signed-in OWNER to redeem a Platform-Owner-issued Master Owner (`PLATFORM_OWNER`)
 * or Reseller (`PARTNER`) license key (`AIRA-...`) to upgrade their existing workspace in-place.
 */
export async function upgradeExistingOwnerWithLicenseKeyAtomic(params: {
  organizationId: string;
  actorUserId: string;
  actorEmail: string;
  actorName: string;
  licenseKey: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const normalized = normalizeLicenseCode(params.licenseKey);
  if (normalized.length < 8) {
    throw new LicenseError("Invalid license key format", 400);
  }
  const keyHash = hashLicenseCode(normalized);

  return prisma.$transaction(async (tx) => {
    const lookupKey = await tx.tenantLicenseKey.findUnique({
      where: { keyHash },
    });
    if (!lookupKey) {
      return null;
    }

    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`license_key:${lookupKey.id}`}))`;
    }

    const key = await tx.tenantLicenseKey.findUnique({ where: { id: lookupKey.id } });
    if (!key) throw new LicenseError("License key not found", 404);
    if (key.status !== "AVAILABLE") {
      throw new LicenseError(`License key is ${key.status.toLowerCase()}`, 409);
    }
    if (key.expiresAt && key.expiresAt.getTime() < Date.now()) {
      throw new LicenseError("License key has expired", 403);
    }
    if (key.partnerLicenseId || (key.targetTenantType !== "PLATFORM_OWNER" && key.targetTenantType !== "PARTNER")) {
      throw new LicenseError(
        "Only a Master Owner handover key or Reseller key can upgrade an existing workspace",
        403
      );
    }

    const now = new Date();
    const claimed = await tx.tenantLicenseKey.updateMany({
      where: { id: key.id, status: "AVAILABLE" },
      data: {
        status: "REDEEMED",
        redeemedByEmail: params.actorEmail.trim().toLowerCase(),
        redeemedByOrgId: params.organizationId,
        redeemedAt: now,
      },
    });
    if (claimed.count !== 1) {
      throw new LicenseError("License key has already been redeemed", 409);
    }

    const isSovereign = key.targetTenantType === "PLATFORM_OWNER";
    const licenseExpiresAt =
      !isSovereign && key.durationDays > 0
        ? new Date(now.getTime() + key.durationDays * 24 * 60 * 60 * 1000)
        : null;

    const upgradedOrg = await tx.organization.update({
      where: { id: params.organizationId },
      data: {
        tenantType: isSovereign ? "PLATFORM_OWNER" : "PARTNER",
        planCode: isSovereign ? "ENTERPRISE" : key.planCode,
        maxEmployees: isSovereign ? 0 : key.maxEmployees,
        licenseStatus: "ACTIVE",
        licenseExpiresAt,
        ...(isSovereign ? { parentPartnerOrgId: null, partnerLicenseId: null } : {}),
      },
    });

    let partnerLicense = null;
    if (!isSovereign) {
      const pCode = generatePartnerActivationCode();
      partnerLicense = await tx.partnerLicense.create({
        data: {
          organizationId: upgradedOrg.id,
          activationCodeHash: pCode.hash,
          codePrefix: pCode.prefix,
          status: "ACTIVE",
          maxSubTenants: Math.max(1, key.partnerMaxSubTenants ?? 10),
          maxSeatPool: Math.max(1, key.partnerMaxSeatPool ?? 250),
          expiresAt: licenseExpiresAt,
          activatedAt: now,
          notes: key.label || `Upgraded via ${key.keyPrefix}`,
        },
      });
    }

    await recordTransactionalAuditLog(tx, {
      organizationId: upgradedOrg.id,
      actorId: params.actorUserId,
      actorRole: "OWNER",
      actorName: params.actorName,
      action: isSovereign ? "PLATFORM_OWNER_HANDOVER_UPGRADED" : "PARTNER_LICENSE_ACTIVATED",
      targetEntity: "ORGANIZATION",
      targetId: upgradedOrg.id,
      newValues: {
        keyPrefix: key.keyPrefix,
        tenantType: upgradedOrg.tenantType,
        planCode: upgradedOrg.planCode,
        maxEmployees: upgradedOrg.maxEmployees,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { organization: upgradedOrg, partnerLicense, keyPrefix: key.keyPrefix };
  });
}
