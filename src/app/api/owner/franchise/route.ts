import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireTenantPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const createNetworkSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
});

function generateNetworkCode(name: string): string {
  const prefix =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "")
      .slice(0, 5) || "NET";
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `FRN-${prefix}-${suffix}`;
}

export async function GET(req: Request) {
  const auth = await requireTenantPermission(req, "FRANCHISE_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  const [ownedNetworks, memberships] = await Promise.all([
    prisma.franchiseNetwork.findMany({
      where: { ownerOrgId: access.organizationId },
      orderBy: { createdAt: "desc" },
      include: {
        memberships: {
          orderBy: { joinedAt: "desc" },
          include: {
            organization: {
              select: { id: true, name: true, locationLabel: true },
            },
          },
        },
      },
    }),
    prisma.franchiseMembership.findMany({
      where: { organizationId: access.organizationId },
      orderBy: { joinedAt: "desc" },
      include: {
        network: {
          select: {
            id: true,
            name: true,
            code: true,
            description: true,
            ownerOrgId: true,
            createdAt: true,
          },
        },
      },
    }),
  ]);

  return NextResponse.json({
    ownedNetworks: ownedNetworks.map((n) => ({
      id: n.id,
      name: n.name,
      code: n.code,
      description: n.description,
      createdAt: n.createdAt,
      members: n.memberships.map((m) => ({
        id: m.id,
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        locationLabel: m.organization.locationLabel,
        status: m.status,
        shareAggregateMetrics: m.shareAggregateMetrics,
        joinedAt: m.joinedAt,
      })),
    })),
    joinedMemberships: memberships.map((m) => ({
      id: m.id,
      networkId: m.networkId,
      networkName: m.network.name,
      networkCode: m.network.code,
      description: m.network.description,
      status: m.status,
      shareAggregateMetrics: m.shareAggregateMetrics,
      joinedAt: m.joinedAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireTenantPermission(req, "FRANCHISE_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  if (!access.isOwner) {
    return NextResponse.json(
      { error: "Only workspace owners can create a franchise network" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createNetworkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const code = generateNetworkCode(parsed.data.name);

  const network = await prisma.$transaction(async (tx) => {
    const net = await tx.franchiseNetwork.create({
      data: {
        name: parsed.data.name,
        code,
        ownerOrgId: access.organizationId,
        description: parsed.data.description || null,
      },
    });
    await tx.franchiseMembership.create({
      data: {
        networkId: net.id,
        organizationId: access.organizationId,
        status: "ACTIVE",
        shareAggregateMetrics: true,
      },
    });
    return net;
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "FRANCHISE_NETWORK_CREATED",
    targetEntity: "FRANCHISE_NETWORK",
    targetId: network.id,
    newValues: { name: network.name, code: network.code },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ network }, { status: 201 });
}
