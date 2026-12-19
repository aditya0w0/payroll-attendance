import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireActiveLicenseIssuer } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;

  const { access, isPlatformOwner, partnerLicenseId } = auth;

  const keyWhere = isPlatformOwner
    ? {
        OR: [
          { issuerOrgId: access.organizationId },
          ...(partnerLicenseId ? [{ partnerLicenseId }] : []),
        ],
      }
    : { partnerLicenseId: partnerLicenseId! };

  const subTenantWhere = isPlatformOwner
    ? {
        id: { not: access.organizationId },
        parentPartnerOrgId: access.organizationId,
      }
    : {
        parentPartnerOrgId: access.organizationId,
        partnerLicenseId: partnerLicenseId!,
      };

  const [license, keys, subTenants] = await Promise.all([
    partnerLicenseId
      ? prisma.partnerLicense.findUnique({
          where: { id: partnerLicenseId },
          select: {
            id: true,
            codePrefix: true,
            status: true,
            maxSubTenants: true,
            usedSubTenants: true,
            maxSeatPool: true,
            allocatedSeats: true,
            expiresAt: true,
            activatedAt: true,
          },
        })
      : Promise.resolve(null),
    prisma.tenantLicenseKey.findMany({
      where: keyWhere,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        keyPrefix: true,
        label: true,
        targetTenantType: true,
        planCode: true,
        maxEmployees: true,
        partnerMaxSubTenants: true,
        partnerMaxSeatPool: true,
        durationDays: true,
        status: true,
        redeemedByOrgId: true,
        redeemedByEmail: true,
        redeemedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    }),
    // Privacy boundary: strictly license metadata only — NO employees, salaries, attendance, or audit logs
    prisma.organization.findMany({
      where: subTenantWhere,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        tenantType: true,
        planCode: true,
        maxEmployees: true,
        licenseStatus: true,
        licenseExpiresAt: true,
        createdAt: true,
      },
    }),
  ]);

  if (!isPlatformOwner && !license) {
    return NextResponse.json({ error: "Partner license not found" }, { status: 404 });
  }

  const totalSeatsAllocated = subTenants.reduce((acc, st) => acc + (st.maxEmployees || 0), 0);

  return NextResponse.json({
    issuerMode: isPlatformOwner ? "PLATFORM_OWNER" : "PARTNER",
    partnerLicense: isPlatformOwner
      ? {
          id: "platform-owner",
          codePrefix: "FULL-SYSTEM-OWNER",
          status: "ACTIVE",
          unlimited: true,
          maxSubTenants: null,
          usedSubTenants: subTenants.length,
          remainingSubTenants: null,
          maxSeatPool: null,
          allocatedSeats: totalSeatsAllocated,
          remainingSeatPool: null,
          expiresAt: null,
          activatedAt: null,
        }
      : {
          ...license!,
          unlimited: false,
          remainingSubTenants: Math.max(0, license!.maxSubTenants - license!.usedSubTenants),
          remainingSeatPool: Math.max(0, license!.maxSeatPool - license!.allocatedSeats),
        },
    keys,
    subTenants,
  });
}
