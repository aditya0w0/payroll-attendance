import { NextResponse } from "next/server";
import { prisma } from "./db";
import { getCurrentUser } from "./auth";
import { requireOwnerOrgId } from "./tenant";

export const TENANT_PERMISSIONS = [
  "DASHBOARD_VIEW",
  "ATTENDANCE_VIEW",
  "ATTENDANCE_CORRECT",
  "EMPLOYEES_MANAGE",
  "SHIFTS_MANAGE",
  "PAYROLL_VIEW",
  "PAYROLL_MANAGE",
  "OFFICE_MANAGE",
  "DEVICES_MANAGE",
  "BRANCHES_MANAGE",
  "ADMINS_MANAGE",
  "FRANCHISE_MANAGE",
  "PARTNER_LICENSES_MANAGE",
] as const;

export type TenantPermission = (typeof TENANT_PERMISSIONS)[number];

export const ADMIN_ROLES = [
  "OWNER",
  "ORG_MANAGER",
  "REGIONAL_MANAGER",
  "BRANCH_MANAGER",
  "SUPERVISOR",
] as const;

export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_SCOPE_TYPES = [
  "ORGANIZATION",
  "SELECTED_BRANCHES",
  "SINGLE_BRANCH",
] as const;

export type AdminScopeType = (typeof ADMIN_SCOPE_TYPES)[number];

export const ROLE_RANK: Record<AdminRole, number> = {
  OWNER: 100,
  ORG_MANAGER: 80,
  REGIONAL_MANAGER: 60,
  BRANCH_MANAGER: 40,
  SUPERVISOR: 20,
};

/**
 * Permissions that can NEVER be delegated to non-OWNER accounts.
 */
export const OWNER_ONLY_PERMISSIONS = new Set<TenantPermission>([
  "PARTNER_LICENSES_MANAGE",
]);

export const DEFAULT_ROLE_PERMISSIONS: Record<Exclude<AdminRole, "OWNER">, TenantPermission[]> = {
  ORG_MANAGER: [
    "DASHBOARD_VIEW",
    "ATTENDANCE_VIEW",
    "ATTENDANCE_CORRECT",
    "EMPLOYEES_MANAGE",
    "SHIFTS_MANAGE",
    "PAYROLL_VIEW",
    "PAYROLL_MANAGE",
    "OFFICE_MANAGE",
    "DEVICES_MANAGE",
    "BRANCHES_MANAGE",
    "ADMINS_MANAGE",
  ],
  REGIONAL_MANAGER: [
    "DASHBOARD_VIEW",
    "ATTENDANCE_VIEW",
    "ATTENDANCE_CORRECT",
    "EMPLOYEES_MANAGE",
    "SHIFTS_MANAGE",
    "PAYROLL_VIEW",
    "OFFICE_MANAGE",
    "DEVICES_MANAGE",
  ],
  BRANCH_MANAGER: [
    "DASHBOARD_VIEW",
    "ATTENDANCE_VIEW",
    "ATTENDANCE_CORRECT",
    "EMPLOYEES_MANAGE",
    "DEVICES_MANAGE",
  ],
  SUPERVISOR: ["DASHBOARD_VIEW", "ATTENDANCE_VIEW"],
};

export interface ResolvedAdminAccess {
  userId: string;
  email: string;
  username: string;
  organizationId: string;
  role: AdminRole;
  scopeType: AdminScopeType;
  permissions: TenantPermission[];
  /** `null` means all branches within the organization; array means strictly restricted IDs. */
  branchIds: string[] | null;
  isOwner: boolean;
  tenantType: "STANDARD" | "PARTNER";
  licenseStatus: "ACTIVE" | "SUSPENDED" | "EXPIRED";
  partnerLicenseId: string | null;
  partnerStatus: "NONE" | "ACTIVE" | "SUSPENDED" | "REVOKED" | "EXPIRED";
}

function isLicenseExpired(expiresAt: Date | null | undefined): boolean {
  return Boolean(expiresAt && expiresAt.getTime() < Date.now());
}

export async function resolveAdminAccessForUser(user: {
  id: string;
  email?: string | null;
  username: string;
  role: string;
  organizationId?: string | null;
}): Promise<ResolvedAdminAccess | null> {
  if (user.role === "EMPLOYEE") {
    return null;
  }

  let orgId = user.organizationId ?? null;
  if (user.role === "OWNER" && !orgId) {
    orgId = await requireOwnerOrgId(user);
  }
  if (!orgId) {
    return null;
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: {
      id: true,
      tenantType: true,
      licenseStatus: true,
      licenseExpiresAt: true,
    },
  });
  if (!org) return null;

  const effectiveLicenseStatus: "ACTIVE" | "SUSPENDED" | "EXPIRED" =
    org.licenseStatus === "SUSPENDED"
      ? "SUSPENDED"
      : isLicenseExpired(org.licenseExpiresAt) || org.licenseStatus === "EXPIRED"
        ? "EXPIRED"
        : "ACTIVE";

  const isPartnerOrg = org.tenantType === "PARTNER";

  if (user.role === "OWNER") {
    let partnerLicenseId: string | null = null;
    let partnerStatus: ResolvedAdminAccess["partnerStatus"] = "NONE";

    if (isPartnerOrg && typeof prisma.partnerLicense?.findFirst === "function") {
      const latestPartner = await prisma.partnerLicense.findFirst({
        where: { organizationId: org.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, expiresAt: true },
      });
      if (latestPartner) {
        partnerLicenseId = latestPartner.id;
        if (latestPartner.status === "ACTIVE" && isLicenseExpired(latestPartner.expiresAt)) {
          partnerStatus = "EXPIRED";
        } else if (
          latestPartner.status === "ACTIVE" ||
          latestPartner.status === "SUSPENDED" ||
          latestPartner.status === "REVOKED" ||
          latestPartner.status === "EXPIRED"
        ) {
          partnerStatus = latestPartner.status;
        }
      }
    }

    const permissions: TenantPermission[] = isPartnerOrg && partnerStatus === "ACTIVE"
      ? [...TENANT_PERMISSIONS]
      : TENANT_PERMISSIONS.filter((p) => p !== "PARTNER_LICENSES_MANAGE");

    return {
      userId: user.id,
      email: user.email ?? "",
      username: user.username,
      organizationId: org.id,
      role: "OWNER",
      scopeType: "ORGANIZATION",
      permissions,
      branchIds: null,
      isOwner: true,
      tenantType: isPartnerOrg ? "PARTNER" : "STANDARD",
      licenseStatus: effectiveLicenseStatus,
      partnerLicenseId,
      partnerStatus,
    };
  }

  // Delegated admin / manager resolution
  if (typeof prisma.adminRoleAssignment?.findFirst !== "function") {
    return null;
  }

  const assignment = await prisma.adminRoleAssignment.findFirst({
    where: {
      organizationId: org.id,
      userId: user.id,
      status: "ACTIVE",
    },
    include: {
      branchScopes: { select: { branchId: true } },
    },
  });

  if (!assignment) return null;

  const role = ADMIN_ROLES.includes(assignment.role as AdminRole)
    ? (assignment.role as AdminRole)
    : "SUPERVISOR";

  const scopeType = ADMIN_SCOPE_TYPES.includes(assignment.scopeType as AdminScopeType)
    ? (assignment.scopeType as AdminScopeType)
    : "SINGLE_BRANCH";

  // Hard strip owner-only permissions even if DB row were tampered with
  const permissions = (assignment.permissions || []).filter(
    (p): p is TenantPermission =>
      (TENANT_PERMISSIONS as readonly string[]).includes(p) &&
      !OWNER_ONLY_PERMISSIONS.has(p as TenantPermission)
  );

  const branchIds =
    scopeType === "ORGANIZATION"
      ? null
      : assignment.branchScopes.map((s) => s.branchId);

  return {
    userId: user.id,
    email: user.email ?? "",
    username: user.username,
    organizationId: org.id,
    role: role === "OWNER" ? "ORG_MANAGER" : role, // Never allow delegated row to claim OWNER
    scopeType,
    permissions,
    branchIds,
    isOwner: false,
    tenantType: isPartnerOrg ? "PARTNER" : "STANDARD",
    licenseStatus: effectiveLicenseStatus,
    partnerLicenseId: null,
    partnerStatus: "NONE",
  };
}

export function hasPermission(access: ResolvedAdminAccess, permission: TenantPermission): boolean {
  if (permission === "PARTNER_LICENSES_MANAGE") {
    return (
      access.isOwner &&
      access.tenantType === "PARTNER" &&
      access.partnerStatus === "ACTIVE" &&
      access.licenseStatus === "ACTIVE"
    );
  }
  return access.permissions.includes(permission);
}

export function canAccessBranch(access: ResolvedAdminAccess, branchId: string | null | undefined): boolean {
  if (access.branchIds === null || access.scopeType === "ORGANIZATION") {
    return true;
  }
  if (!branchId) {
    // Non-org-scoped managers cannot access unassigned/global records
    return false;
  }
  return access.branchIds.includes(branchId);
}

/**
 * Throws an error message string if `actor` tries to assign a role, permission, or branch scope
 * exceeding their own authority (anti privilege escalation).
 */
export function assertNoPrivilegeEscalation(
  actor: ResolvedAdminAccess,
  target: {
    role: AdminRole;
    scopeType: AdminScopeType;
    permissions: TenantPermission[];
    branchIds: string[];
    existingTargetRole?: AdminRole;
  }
): { ok: true } | { ok: false; error: string } {
  if (target.role === "OWNER") {
    return { ok: false, error: "Cannot assign or delegate OWNER role" };
  }
  if (target.existingTargetRole === "OWNER") {
    return { ok: false, error: "Cannot modify or demote organization OWNER" };
  }

  for (const perm of target.permissions) {
    if (OWNER_ONLY_PERMISSIONS.has(perm)) {
      return { ok: false, error: `Permission ${perm} cannot be delegated` };
    }
    if (!actor.isOwner && !actor.permissions.includes(perm)) {
      return { ok: false, error: `Cannot grant permission ${perm} that you do not hold` };
    }
  }

  if (!actor.isOwner) {
    if (ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) {
      return { ok: false, error: "Cannot assign a role equal to or higher than your own" };
    }
    if (target.scopeType === "ORGANIZATION" && actor.scopeType !== "ORGANIZATION") {
      return { ok: false, error: "Cannot expand scope to the entire organization" };
    }
    if (actor.branchIds !== null) {
      for (const bid of target.branchIds) {
        if (!actor.branchIds.includes(bid)) {
          return { ok: false, error: "Cannot grant access to branches outside your own scope" };
        }
      }
    }
  }

  if (target.scopeType === "SINGLE_BRANCH" && target.branchIds.length !== 1) {
    return { ok: false, error: "SINGLE_BRANCH scope requires exactly 1 branch" };
  }
  if (target.scopeType === "SELECTED_BRANCHES" && target.branchIds.length === 0) {
    return { ok: false, error: "SELECTED_BRANCHES scope requires at least 1 branch" };
  }

  return { ok: true };
}

export async function requireTenantPermission(
  req: Request,
  permission: TenantPermission
): Promise<{ ok: true; access: ResolvedAdminAccess } | { ok: false; response: NextResponse }> {
  const current = await getCurrentUser(req);
  if (!current) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
    };
  }

  const access = await resolveAdminAccessForUser(current.user);
  if (!access) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Admin authorization required" }, { status: 403 }),
    };
  }

  if (access.licenseStatus !== "ACTIVE" && permission !== "DASHBOARD_VIEW") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Workspace license is ${access.licenseStatus.toLowerCase()}` },
        { status: 403 }
      ),
    };
  }

  if (!hasPermission(access, permission)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Missing required permission: ${permission}` },
        { status: 403 }
      ),
    };
  }

  return { ok: true, access };
}

export function requireBranchAccess(
  access: ResolvedAdminAccess,
  branchId: string | null | undefined
): { ok: true } | { ok: false; response: NextResponse } {
  if (canAccessBranch(access, branchId)) {
    return { ok: true };
  }
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Access denied for the requested branch" },
      { status: 403 }
    ),
  };
}

export async function requireActivePartnerLicense(req: Request): Promise<
  | { ok: true; access: ResolvedAdminAccess; partnerLicenseId: string }
  | { ok: false; response: NextResponse }
> {
  const auth = await requireTenantPermission(req, "PARTNER_LICENSES_MANAGE");
  if (!auth.ok) return auth;

  if (!auth.access.partnerLicenseId || auth.access.partnerStatus !== "ACTIVE") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Active Partner License required" },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    access: auth.access,
    partnerLicenseId: auth.access.partnerLicenseId,
  };
}
