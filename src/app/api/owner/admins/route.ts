import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  ADMIN_ROLES,
  ADMIN_SCOPE_TYPES,
  DEFAULT_ROLE_PERMISSIONS,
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

const createAdminSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(80).optional(),
  password: z.string().min(8).max(128).optional(),
  role: z.enum(ADMIN_ROLES).refine((r) => r !== "OWNER", "Cannot assign OWNER role"),
  scopeType: z.enum(ADMIN_SCOPE_TYPES),
  branchIds: z.array(z.string().min(1)).default([]),
  permissions: z.array(z.enum(TENANT_PERMISSIONS)).optional(),
});

export async function GET(req: Request) {
  const auth = await requireTenantPermission(req, "ADMINS_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  const assignments = await prisma.adminRoleAssignment.findMany({
    where: {
      organizationId: access.organizationId,
    },
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: { id: true, email: true, username: true, role: true, status: true, createdAt: true },
      },
      branchScopes: {
        include: {
          branch: { select: { id: true, name: true, code: true } },
        },
      },
    },
  });

  const ownerUsers = await prisma.user.findMany({
    where: { organizationId: access.organizationId, role: "OWNER" },
    select: { id: true, email: true, username: true, role: true, status: true, createdAt: true },
  });

  return NextResponse.json({
    owners: ownerUsers,
    admins: assignments.map((a) => ({
      id: a.id,
      userId: a.userId,
      email: a.user.email,
      username: a.user.username,
      userStatus: a.user.status,
      role: a.role,
      scopeType: a.scopeType,
      permissions: a.permissions,
      status: a.status,
      branchIds: a.branchScopes.map((s) => s.branchId),
      branches: a.branchScopes.map((s) => s.branch),
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireTenantPermission(req, "ADMINS_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  const body = await req.json().catch(() => null);
  const parsed = createAdminSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const role = parsed.data.role as Exclude<AdminRole, "OWNER">;
  const scopeType = parsed.data.scopeType as AdminScopeType;
  const uniqueBranchIds = Array.from(new Set(parsed.data.branchIds));
  const permissions: TenantPermission[] = parsed.data.permissions
    ? Array.from(new Set(parsed.data.permissions))
    : [...DEFAULT_ROLE_PERMISSIONS[role]];

  const escalationCheck = assertNoPrivilegeEscalation(access, {
    role,
    scopeType,
    permissions,
    branchIds: uniqueBranchIds,
  });
  if (!escalationCheck.ok) {
    return NextResponse.json({ error: escalationCheck.error }, { status: 403 });
  }

  // Verify every requested branch belongs strictly to this tenant
  if (uniqueBranchIds.length > 0) {
    const validBranches = await prisma.branch.findMany({
      where: { organizationId: access.organizationId, id: { in: uniqueBranchIds } },
      select: { id: true },
    });
    if (validBranches.length !== uniqueBranchIds.length) {
      return NextResponse.json(
        { error: "One or more branches do not belong to this workspace" },
        { status: 400 }
      );
    }
  }

  const email = parsed.data.email;
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true, organizationId: true, role: true, username: true },
  });

  if (existingUser && existingUser.organizationId && existingUser.organizationId !== access.organizationId) {
    return NextResponse.json(
      { error: "User email is already registered to another workspace" },
      { status: 409 }
    );
  }
  if (existingUser && existingUser.role === "OWNER") {
    return NextResponse.json(
      { error: "Organization OWNER cannot be assigned as a delegated manager" },
      { status: 409 }
    );
  }

  const tempPassword = parsed.data.password || null;
  const passwordHash = tempPassword
    ? await bcrypt.hash(tempPassword, 10)
    : "$2a$10$auth0.google.only.placeholder.hash.000000000000000000";

  const created = await prisma.$transaction(async (tx) => {
    let targetUserId = existingUser?.id;
    let targetUsername = existingUser?.username;

    if (!targetUserId) {
      const base = (parsed.data.name || email.split("@")[0])
        .replace(/[^a-z0-9_]/gi, "_")
        .toLowerCase()
        .slice(0, 18);
      targetUsername = `${base || "mgr"}_${crypto.randomBytes(2).toString("hex")}`;
      const newUser = await tx.user.create({
        data: {
          organizationId: access.organizationId,
          email,
          username: targetUsername,
          passwordHash,
          role: "MANAGER",
          status: "ACTIVE",
        },
        select: { id: true, username: true },
      });
      targetUserId = newUser.id;
      targetUsername = newUser.username;
    } else {
      await tx.user.update({
        where: { id: targetUserId },
        data: {
          organizationId: access.organizationId,
          role: "MANAGER",
          status: "ACTIVE",
          ...(tempPassword ? { passwordHash } : {}),
        },
      });
    }

    const existingAssignment = await tx.adminRoleAssignment.findUnique({
      where: {
        organizationId_userId: { organizationId: access.organizationId, userId: targetUserId },
      },
    });
    if (existingAssignment) {
      throw Object.assign(new Error("User already has an admin assignment in this workspace"), {
        status: 409,
      });
    }

    const assignment = await tx.adminRoleAssignment.create({
      data: {
        organizationId: access.organizationId,
        userId: targetUserId,
        role,
        scopeType,
        permissions,
        status: "ACTIVE",
        assignedByUserId: access.userId,
        branchScopes: {
          create: uniqueBranchIds.map((branchId) => ({ branchId })),
        },
      },
      include: {
        user: { select: { id: true, email: true, username: true, status: true } },
        branchScopes: { include: { branch: { select: { id: true, name: true, code: true } } } },
      },
    });

    return assignment;
  }).catch((err: any) => {
    if (err?.status === 409) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  });

  if (created instanceof NextResponse) return created;

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "ADMIN_ROLE_ASSIGNED",
    targetEntity: "ADMIN_ROLE_ASSIGNMENT",
    targetId: created.id,
    newValues: {
      email: created.user.email,
      role: created.role,
      scopeType: created.scopeType,
      permissions: created.permissions,
      branchIds: uniqueBranchIds,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json(
    {
      admin: {
        id: created.id,
        userId: created.userId,
        email: created.user.email,
        username: created.user.username,
        userStatus: created.user.status,
        role: created.role,
        scopeType: created.scopeType,
        permissions: created.permissions,
        status: created.status,
        branchIds: created.branchScopes.map((s) => s.branchId),
        branches: created.branchScopes.map((s) => s.branch),
        createdAt: created.createdAt,
      },
    },
    { status: 201 }
  );
}
