import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireTenantPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const joinSchema = z.object({
  code: z.string().trim().toUpperCase().min(4).max(40),
  shareAggregateMetrics: z.boolean().default(true),
});

export async function POST(req: Request) {
  const auth = await requireTenantPermission(req, "FRANCHISE_MANAGE");
  if (!auth.ok) return auth.response;
  const { access } = auth;

  if (!access.isOwner) {
    return NextResponse.json(
      { error: "Only workspace owners can join a franchise network" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = joinSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid franchise code required" }, { status: 400 });
  }

  const network = await prisma.franchiseNetwork.findUnique({
    where: { code: parsed.data.code },
    select: { id: true, name: true, code: true },
  });
  if (!network) {
    return NextResponse.json({ error: "Franchise network code not found" }, { status: 404 });
  }

  const membership = await prisma.franchiseMembership.upsert({
    where: {
      networkId_organizationId: {
        networkId: network.id,
        organizationId: access.organizationId,
      },
    },
    update: {
      status: "ACTIVE",
      shareAggregateMetrics: parsed.data.shareAggregateMetrics,
    },
    create: {
      networkId: network.id,
      organizationId: access.organizationId,
      status: "ACTIVE",
      shareAggregateMetrics: parsed.data.shareAggregateMetrics,
    },
  });

  await recordAuditLog({
    organizationId: access.organizationId,
    actorId: access.userId,
    actorRole: access.role,
    actorName: access.username,
    action: "FRANCHISE_NETWORK_JOINED",
    targetEntity: "FRANCHISE_MEMBERSHIP",
    targetId: membership.id,
    newValues: {
      networkCode: network.code,
      shareAggregateMetrics: parsed.data.shareAggregateMetrics,
    },
    ipAddress: extractTrustedClientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  return NextResponse.json({ membership, network }, { status: 201 });
}
