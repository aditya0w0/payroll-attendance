import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireActiveLicenseIssuer } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const updateSubTenantSchema = z.object({
  licenseStatus: z.enum(["ACTIVE", "SUSPENDED", "EXPIRED"]).optional(),
  extendDays: z.number().int().min(1).max(3650).optional(),
  maxEmployees: z.number().int().min(1).max(10000).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  const subTenant = await prisma.organization.findFirst({
    where: auth.isPlatformOwner
      ? {
          id,
          parentPartnerOrgId: auth.access.organizationId,
        }
      : {
          id,
          parentPartnerOrgId: auth.access.organizationId,
          partnerLicenseId: auth.partnerLicenseId!,
        },
    select: {
      id: true,
      name: true,
      tenantType: true,
      licenseStatus: true,
      licenseExpiresAt: true,
      planCode: true,
      maxEmployees: true,
    },
  });

  if (!subTenant) {
    return NextResponse.json({ error: "Sub-tenant not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateSubTenantSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Only Platform Owner may freely adjust maxEmployees without seat pool math
  if (parsed.data.maxEmployees !== undefined && !auth.isPlatformOwner) {
    return NextResponse.json(
      { error: "Only Platform Owner can edit sub-tenant seat limits directly" },
      { status: 403 }
    );
  }

  let nextExpiresAt = subTenant.licenseExpiresAt;
  if (parsed.data.extendDays) {
    const baseTime =
      nextExpiresAt && nextExpiresAt.getTime() > Date.now()
        ? nextExpiresAt.getTime()
        : Date.now();
    nextExpiresAt = new Date(baseTime + parsed.data.extendDays * 24 * 60 * 60 * 1000);
  }

  const updated = await prisma.organization.update({
    where: { id: subTenant.id },
    data: {
      ...(parsed.data.licenseStatus ? { licenseStatus: parsed.data.licenseStatus } : {}),
      ...(nextExpiresAt ? { licenseExpiresAt: nextExpiresAt } : {}),
      ...(parsed.data.maxEmployees !== undefined ? { maxEmployees: parsed.data.maxEmployees } : {}),
    },
    select: {
      id: true,
      name: true,
      tenantType: true,
      planCode: true,
      maxEmployees: true,
      licenseStatus: true,
      licenseExpiresAt: true,
    },
  });

  // If suspending/reactivating a Reseller (PARTNER), keep their PartnerLicense status in sync!
  if (subTenant.tenantType === "PARTNER" && parsed.data.licenseStatus) {
    await prisma.partnerLicense.updateMany({
      where: { organizationId: subTenant.id },
      data: {
        status: parsed.data.licenseStatus,
        ...(nextExpiresAt ? { expiresAt: nextExpiresAt } : {}),
      },
    });
  }

  await recordAuditLog({
    organizationId: auth.access.organizationId,
    actorId: auth.access.userId,
    actorRole: auth.access.role,
    actorName: auth.access.username,
    action: "PARTNER_SUB_TENANT_LICENSE_UPDATED",
    targetEntity: "ORGANIZATION",
    targetId: updated.id,
    previousValues: {
      licenseStatus: subTenant.licenseStatus,
      maxEmployees: subTenant.maxEmployees,
      licenseExpiresAt: subTenant.licenseExpiresAt?.toISOString() ?? null,
    },
    newValues: {
      licenseStatus: updated.licenseStatus,
      maxEmployees: updated.maxEmployees,
      licenseExpiresAt: updated.licenseExpiresAt?.toISOString() ?? null,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ subTenant: updated });
}
