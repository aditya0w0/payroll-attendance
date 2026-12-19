import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveAdminAccessForUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const current = await getCurrentUser(req);
  if (!current) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const access = await resolveAdminAccessForUser(current.user);
  if (!access) {
    return NextResponse.json({ error: "Admin authorization required" }, { status: 403 });
  }

  const branches = await prisma.branch.findMany({
    where: {
      organizationId: access.organizationId,
      isActive: true,
      ...(access.branchIds !== null ? { id: { in: access.branchIds } } : {}),
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      isDefault: true,
    },
  });

  const org = await prisma.organization.findUnique({
    where: { id: access.organizationId },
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

  return NextResponse.json({
    access: {
      userId: access.userId,
      role: access.role,
      scopeType: access.scopeType,
      permissions: access.permissions,
      branchIds: access.branchIds,
      isOwner: access.isOwner,
      isPlatformOwner: access.isPlatformOwner,
      tenantType: access.tenantType,
      licenseStatus: access.licenseStatus,
      partnerStatus: access.partnerStatus,
      planCode: org?.planCode ?? "STANDARD",
      maxEmployees: org?.maxEmployees ?? 50,
      licenseExpiresAt: org?.licenseExpiresAt ?? null,
    },
    branches,
  });
}
