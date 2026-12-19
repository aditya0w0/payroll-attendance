import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireActivePartnerLicense } from "@/lib/rbac";
import { generateTenantLicenseKeyCode } from "@/lib/licensing";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const createKeySchema = z.object({
  label: z.string().trim().max(80).optional(),
  planCode: z.enum(["STARTER", "STANDARD", "PRO", "ENTERPRISE"]).default("STANDARD"),
  maxEmployees: z.number().int().min(1).max(1000).default(25),
  durationDays: z.number().int().min(7).max(3650).default(365),
  keyExpiresInDays: z.number().int().min(1).max(365).default(90),
});

export async function GET(req: Request) {
  const auth = await requireActivePartnerLicense(req);
  if (!auth.ok) return auth.response;

  const keys = await prisma.tenantLicenseKey.findMany({
    where: { partnerLicenseId: auth.partnerLicenseId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      keyPrefix: true,
      label: true,
      planCode: true,
      maxEmployees: true,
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
  const auth = await requireActivePartnerLicense(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const license = await prisma.partnerLicense.findUnique({
    where: { id: auth.partnerLicenseId },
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

  const generated = generateTenantLicenseKeyCode();
  const expiresAt = new Date(Date.now() + parsed.data.keyExpiresInDays * 24 * 60 * 60 * 1000);

  const created = await prisma.tenantLicenseKey.create({
    data: {
      partnerLicenseId: auth.partnerLicenseId,
      keyHash: generated.hash,
      keyPrefix: generated.prefix,
      label: parsed.data.label || null,
      planCode: parsed.data.planCode,
      maxEmployees: parsed.data.maxEmployees,
      durationDays: parsed.data.durationDays,
      status: "AVAILABLE",
      expiresAt,
    },
    select: {
      id: true,
      keyPrefix: true,
      label: true,
      planCode: true,
      maxEmployees: true,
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
      planCode: created.planCode,
      maxEmployees: created.maxEmployees,
      durationDays: created.durationDays,
      label: created.label,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  // Plaintext key returned ONCE upon generation; only SHA-256 hash is stored in DB.
  return NextResponse.json(
    {
      key: created,
      plaintextKey: generated.raw,
    },
    { status: 201 }
  );
}
