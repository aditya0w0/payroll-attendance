import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  ADMIN_ROLES,
  ADMIN_SCOPE_TYPES,
  TENANT_PERMISSIONS,
  assertNoPrivilegeEscalation,
  requireTenantPermission,
  type AdminRole,
  type AdminScopeType,
  type TenantPermission,
} from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const updateAdminSchema = z.object({
  role: z.enum(ADMIN_ROLES).refine((r) => r !== "OWNER", "Cannot assign OWNER role").optional(),
  scopeType: z.enum(ADMIN_SCOPE_TYPES).optional(),
  branchIds: z.array(z.string().min(1)).optional(),
  permissions: z.array(z.enum(TENANT_PERMISSIONS)).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "REVOKED"]).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "ADMINS_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const { id } = await context.params;

  const existing = await prisma.adminRoleAssignment.findFirst({
    where: { id, organizationId: access.organizationId },
    include: {
      branchScopes: { select: { branchId: true } },
      user: { select: { id: true, email: true, role: true } },
    },
  });

  if (!existing) {
    return NextResponse.json({ error: "Admin assignment not found" }, { status: 404 });
  }

  if (existing.userId === access.userId) {
    return NextResponse.json(
      { error: "Cannot modify your own permissions or role" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = updateAdminSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const nextRole = (parsed.data.role ?? existing.role) as AdminRole;
  const nextScopeType = (parsed.data.scopeType ?? existing.scopeType) as AdminScopeType;
  const nextPermissions = (parsed.data.permissions ?? existing.permissions) as TenantPermission[];
  const nextBranchIds =
    parsed.data.branchIds !== undefined
      ? Array.from(new Set(parsed.data.branchIds))
      : existing.branchScopes.map((s) => s.branchId);

  const escalationCheck = assertNoPrivilegeEscalation(access, {
    role: nextRole,
    scopeType: nextScopeType,
    permissions: nextPermissions,
    branchIds: nextBranchIds,
    existingTargetRole: existing.user.role === "OWNER" ? "OWNER" : (existing.role as AdminRole),
  });
  if (!escalationCheck.ok) {
    return NextResponse.json({ error: escalationCheck.error }, { status: 403 });
  }

  if (nextBranchIds.length > 0) {
    const validBranches = await prisma.branch.findMany({
      where: { organizationId: access.organizationId, id: { in: nextBranchIds } },
      select: { id: true },
    });
    if (validBranches.length !== nextBranchIds.length) {
      return NextResponse.json(
        { error: "One or more branches do not belong to this workspace" },
        { status: 400 }
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.adminBranchScope.deleteMany({ where: { assignmentId: existing.id } });
    return tx.adminRoleAssignment.update({
      where: { id: existing.id },
      data: {
        role: nextRole,
        scopeType: nextScopeType,
        permissions: nextPermissions,
        status: parsed.data.status ?? existing.status,
        branchScopes: {
          create: nextBranchIds.map((branchId) => ({ branchId })),
        },
      },
      include: {
        user: { select: { id: true, email: true, username: true, status: true } },
        branchScopes: { include: { branch: { select: { id: true, name: true, code: true } } } },
      },
    });
  });

  if (updated.status !== "ACTIVE") {
    await prisma.session.deleteMany({ where: { userId: existing.userId } });
  }

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "ADMIN_ROLE_UPDATED",
    targetEntity: "ADMIN_ROLE_ASSIGNMENT",
    targetId: updated.id,
    previousValues: {
      role: existing.role,
      scopeType: existing.scopeType,
      permissions: existing.permissions,
      status: existing.status,
    },
    newValues: {
      role: updated.role,
      scopeType: updated.scopeType,
      permissions: updated.permissions,
      status: updated.status,
      branchIds: nextBranchIds,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({
    admin: {
      id: updated.id,
      userId: updated.userId,
      email: updated.user.email,
      username: updated.user.username,
      userStatus: updated.user.status,
      role: updated.role,
      scopeType: updated.scopeType,
      permissions: updated.permissions,
      status: updated.status,
      branchIds: updated.branchScopes.map((s) => s.branchId),
      branches: updated.branchScopes.map((s) => s.branch),
      updatedAt: updated.updatedAt,
    },
  });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireTenantPermission(req, "ADMINS_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;
  const { id } = await context.params;

  const existing = await prisma.adminRoleAssignment.findFirst({
    where: { id, organizationId: access.organizationId },
    include: { user: { select: { id: true, email: true, role: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Admin assignment not found" }, { status: 404 });
  }
  if (existing.user.role === "OWNER" || existing.userId === access.userId) {
    return NextResponse.json({ error: "Cannot revoke this account" }, { status: 403 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.adminRoleAssignment.delete({ where: { id: existing.id } });
    await tx.session.deleteMany({ where: { userId: existing.userId } });
    await tx.user.update({
      where: { id: existing.userId },
      data: { status: "INACTIVE" },
    });
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "ADMIN_ROLE_REVOKED",
    targetEntity: "ADMIN_ROLE_ASSIGNMENT",
    targetId: existing.id,
    previousValues: { email: existing.user.email, role: existing.role },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ success: true });
}
