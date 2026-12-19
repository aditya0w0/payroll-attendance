import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireTenantPermission } from "@/lib/rbac";
import { ensureDefaultBranch, generateBranchCode } from "@/lib/branches";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const createBranchSchema = z.object({
  name: z.string().trim().min(2, "Branch name must be at least 2 characters").max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, "Code must be 2-20 uppercase letters, numbers, or dashes")
    .optional(),
  address: z.string().trim().max(200).nullable().optional(),
});

export async function GET(req: Request) {
  const auth = await requireTenantPermission(req, "DASHBOARD_VIEW");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  // Lazily create a default branch if an org has none yet (only for org-scoped actors)
  if (access.branchIds === null) {
    const count = await prisma.branch.count({
      where: { organizationId: access.organizationId },
    });
    if (count === 0) {
      await prisma.$transaction((tx) => ensureDefaultBranch(tx, access.organizationId, "Kantor Utama"));
    }
  }

  const branches = await prisma.branch.findMany({
    where: {
      organizationId: access.organizationId,
      ...(access.branchIds !== null ? { id: { in: access.branchIds } } : {}),
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    include: {
      officeConfigs: {
        orderBy: { updatedAt: "desc" },
        take: 1,
        select: {
          id: true,
          officeName: true,
          latitude: true,
          longitude: true,
          radiusMeters: true,
          enforceGeofence: true,
        },
      },
      _count: {
        select: {
          employees: true,
          adminScopes: true,
        },
      },
    },
  });

  return NextResponse.json({ branches });
}

export async function POST(req: Request) {
  const auth = await requireTenantPermission(req, "BRANCHES_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  if (access.scopeType !== "ORGANIZATION") {
    return NextResponse.json(
      { error: "Organization-wide scope required to create branches" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createBranchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const code = parsed.data.code || generateBranchCode(parsed.data.name);

  const existing = await prisma.branch.findUnique({
    where: { organizationId_code: { organizationId: access.organizationId, code } },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json({ error: "Branch code already exists in this workspace" }, { status: 409 });
  }

  const branch = await prisma.branch.create({
    data: {
      organizationId: access.organizationId,
      name: parsed.data.name,
      code,
      address: parsed.data.address || null,
      isDefault: false,
      isActive: true,
    },
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "BRANCH_CREATED",
    targetEntity: "BRANCH",
    targetId: branch.id,
    newValues: { name: branch.name, code: branch.code, address: branch.address },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ branch }, { status: 201 });
}
