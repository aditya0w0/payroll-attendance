import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireActiveLicenseIssuer } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  const existing = await prisma.tenantLicenseKey.findFirst({
    where: auth.isPlatformOwner
      ? { id, issuerOrgId: auth.access.organizationId }
      : { id, partnerLicenseId: auth.partnerLicenseId! },
  });
  if (!existing) {
    return NextResponse.json({ error: "License key not found" }, { status: 404 });
  }
  if (existing.status !== "AVAILABLE") {
    return NextResponse.json(
      { error: `Cannot revoke key with status ${existing.status}` },
      { status: 409 }
    );
  }

  const updated = await prisma.tenantLicenseKey.update({
    where: { id: existing.id },
    data: { status: "REVOKED", revokedAt: new Date() },
    select: {
      id: true,
      keyPrefix: true,
      status: true,
      revokedAt: true,
    },
  });

  await recordAuditLog({
    organizationId: auth.access.organizationId,
    actorId: auth.access.userId,
    actorRole: auth.access.role,
    actorName: auth.access.username,
    action: "TENANT_LICENSE_KEY_REVOKED",
    targetEntity: "TENANT_LICENSE_KEY",
    targetId: updated.id,
    previousValues: { status: existing.status, keyPrefix: existing.keyPrefix },
    newValues: { status: updated.status },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ key: updated });
}
