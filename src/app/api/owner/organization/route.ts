import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { ensureOwnerOrganization, generateJoinCode } from "@/lib/tenant";
import { isValidIanaTimeZone } from "@/lib/timezone";

const updateOrgSchema = z.object({
  name: z.string().trim().min(2, "Business name must be at least 2 characters").max(80).optional(),
  locationLabel: z.string().trim().max(80).nullable().optional(),
  timezone: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .refine((tz) => isValidIanaTimeZone(tz), "Invalid IANA timezone identifier")
    .optional(),
  regenerateJoinCode: z.boolean().optional(),
});

const ORG_SELECT = {
  id: true,
  name: true,
  locationLabel: true,
  slug: true,
  joinCode: true,
  timezone: true,
  createdAt: true,
} as const;

function formatOrgDisplayName(name: string, locationLabel?: string | null): string {
  const cleanName = name.trim();
  const cleanLoc = (locationLabel || "").trim();
  if (!cleanLoc) return cleanName;
  if (cleanName.toLowerCase().endsWith(cleanLoc.toLowerCase())) return cleanName;
  return `${cleanName} · ${cleanLoc}`;
}

export const dynamic = "force-dynamic";

async function generateUniqueJoinCode(orgName: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const candidate = generateJoinCode(orgName);
    const existing = await prisma.organization.findUnique({
      where: { joinCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return `AIRA-${Date.now().toString().slice(-4)}`;
}

export async function GET(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const orgId =
    current.user.organizationId ??
    (await ensureOwnerOrganization(current.user.id, current.user.username));

  let org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: ORG_SELECT,
  });

  if (!org) {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }

  if (!org.joinCode) {
    const newCode = await generateUniqueJoinCode(org.name);
    org = await prisma.organization.update({
      where: { id: org.id },
      data: { joinCode: newCode },
      select: ORG_SELECT,
    });
  }

  return NextResponse.json({
    organization: {
      ...org,
      displayName: formatOrgDisplayName(org.name, org.locationLabel),
    },
  });
}

export async function PATCH(req: NextRequest) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateOrgSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation error", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const orgId =
    current.user.organizationId ??
    (await ensureOwnerOrganization(current.user.id, current.user.username));

  const existing = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!existing) {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }

  const nextName = parsed.data.name ?? existing.name;
  const nextLocationLabel =
    parsed.data.locationLabel !== undefined
      ? (parsed.data.locationLabel || "").trim() || null
      : existing.locationLabel;
  const nextJoinCode =
    parsed.data.regenerateJoinCode || !existing.joinCode
      ? await generateUniqueJoinCode(nextName)
      : existing.joinCode;
  const displayName = formatOrgDisplayName(nextName, nextLocationLabel);

  const updated = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.update({
      where: { id: orgId },
      data: {
        name: nextName,
        locationLabel: nextLocationLabel,
        timezone: parsed.data.timezone ?? existing.timezone,
        joinCode: nextJoinCode,
      },
      select: ORG_SELECT,
    });

    if (parsed.data.name !== undefined || parsed.data.locationLabel !== undefined) {
      await tx.officeConfig.updateMany({
        where: { organizationId: orgId },
        data: { officeName: displayName },
      });
    }

    return org;
  });

  await recordAuditLog({
    actorId: current.user.id,
    actorRole: "OWNER",
    actorName: current.user.username,
    action: "ORGANIZATION_UPDATED",
    targetEntity: "ORGANIZATION",
    targetId: updated.id,
    previousValues: {
      name: existing.name,
      locationLabel: existing.locationLabel,
      timezone: existing.timezone,
      joinCode: existing.joinCode,
    },
    newValues: {
      name: updated.name,
      locationLabel: updated.locationLabel,
      timezone: updated.timezone,
      joinCode: updated.joinCode,
    },
    reason: parsed.data.regenerateJoinCode
      ? "Owner updated workspace profile and regenerated store join code"
      : "Owner updated business workspace name and location",
  });

  return NextResponse.json({
    success: true,
    organization: {
      ...updated,
      displayName,
    },
  });
}
