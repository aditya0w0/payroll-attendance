import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireActiveLicenseIssuer } from "@/lib/rbac";
import { generateTenantLicenseKeyCode } from "@/lib/licensing";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const createKeySchema = z.object({
  label: z.string().trim().max(80).optional(),
  targetTenantType: z.enum(["STANDARD", "PARTNER", "PLATFORM_OWNER"]).default("STANDARD"),
  planCode: z.enum(["STARTER", "STANDARD", "PRO", "ENTERPRISE"]).default("STANDARD"),
  maxEmployees: z.number().int().min(0).max(10000).default(25),
  partnerMaxSubTenants: z.number().int().min(1).max(10000).optional(),
  partnerMaxSeatPool: z.number().int().min(1).max(500000).optional(),
  durationDays: z.number().int().min(0).max(3650).default(365), // 0 = lifetime
  keyExpiresInDays: z.number().int().min(1).max(365).default(90),
});

export async function GET(req: Request) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;

  const where = auth.isPlatformOwner
    ? { issuerOrgId: auth.access.organizationId }
    : { partnerLicenseId: auth.partnerLicenseId! };

  const keys = await prisma.tenantLicenseKey.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      keyPrefix: true,
      label: true,
      targetTenantType: true,
      planCode: true,
      maxEmployees: true,
      partnerMaxSubTenants: true,
      partnerMaxSeatPool: true,
      durationDays: true,
      status: true,
      redeemedByOrgId: true,
      redeemedByEmail: true,
      redeemedAt: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ keys });
}

export async function POST(req: Request) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Only Platform Owner may issue Reseller (PARTNER) or Master Owner (PLATFORM_OWNER) keys
  if (
    (parsed.data.targetTenantType === "PARTNER" ||
      parsed.data.targetTenantType === "PLATFORM_OWNER") &&
    !auth.isPlatformOwner
  ) {
    return NextResponse.json(
      { error: "Only a Platform Owner can issue Reseller or Master Owner license keys" },
      { status: 403 }
    );
  }

  const isMasterOwnerKey = auth.isPlatformOwner && parsed.data.targetTenantType === "PLATFORM_OWNER";
  if (!isMasterOwnerKey && parsed.data.maxEmployees < 1) {
    return NextResponse.json(
      { error: "maxEmployees must be at least 1 for Client and Reseller keys" },
      { status: 400 }
    );
  }

  if (!auth.isPlatformOwner) {
    const license = await prisma.partnerLicense.findUnique({
      where: { id: auth.partnerLicenseId! },
      select: {
        id: true,
        maxSubTenants: true,
        usedSubTenants: true,
        maxSeatPool: true,
        allocatedSeats: true,
      },
    });
    if (!license) {
      return NextResponse.json({ error: "Partner license not found" }, { status: 404 });
    }

    const availableSubTenants = license.maxSubTenants - license.usedSubTenants;
    const availableSeats = license.maxSeatPool - license.allocatedSeats;
    if (availableSubTenants <= 0) {
      return NextResponse.json(
        { error: "Partner sub-tenant quota is exhausted" },
        { status: 409 }
      );
    }
    if (parsed.data.maxEmployees > availableSeats) {
      return NextResponse.json(
        { error: `Only ${availableSeats} seats remain in your partner seat pool` },
        { status: 409 }
      );
    }
  }

  const generated = generateTenantLicenseKeyCode();
  const expiresAt = new Date(Date.now() + parsed.data.keyExpiresInDays * 24 * 60 * 60 * 1000);
  const isResellerKey = auth.isPlatformOwner && parsed.data.targetTenantType === "PARTNER";
  const resolvedTargetType = isMasterOwnerKey
    ? "PLATFORM_OWNER"
    : isResellerKey
      ? "PARTNER"
      : "STANDARD";

  const created = await prisma.tenantLicenseKey.create({
    data: {
      issuerOrgId: auth.access.organizationId,
      partnerLicenseId: auth.isPlatformOwner ? null : auth.partnerLicenseId,
      keyHash: generated.hash,
      keyPrefix: generated.prefix,
      label: parsed.data.label || null,
      targetTenantType: resolvedTargetType,
      planCode: isMasterOwnerKey ? "ENTERPRISE" : parsed.data.planCode,
      maxEmployees: isMasterOwnerKey ? 0 : parsed.data.maxEmployees,
      partnerMaxSubTenants: isResellerKey ? (parsed.data.partnerMaxSubTenants ?? 10) : null,
      partnerMaxSeatPool: isResellerKey ? (parsed.data.partnerMaxSeatPool ?? 250) : null,
      durationDays: isMasterOwnerKey ? 0 : parsed.data.durationDays,
      status: "AVAILABLE",
      expiresAt,
    },
    select: {
      id: true,
      keyPrefix: true,
      label: true,
      targetTenantType: true,
      planCode: true,
      maxEmployees: true,
      partnerMaxSubTenants: true,
      partnerMaxSeatPool: true,
      durationDays: true,
      status: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  await recordAuditLog({
    organizationId: auth.access.organizationId,
    actorId: auth.access.userId,
    actorRole: auth.access.role,
    actorName: auth.access.username,
    action: "TENANT_LICENSE_KEY_CREATED",
    targetEntity: "TENANT_LICENSE_KEY",
    targetId: created.id,
    newValues: {
      keyPrefix: created.keyPrefix,
      targetTenantType: created.targetTenantType,
      planCode: created.planCode,
      maxEmployees: created.maxEmployees,
      durationDays: created.durationDays,
      label: created.label,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json(
    {
      key: created,
      plaintextKey: generated.raw,
    },
    { status: 201 }
  );
}
