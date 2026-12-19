import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireActivePartnerLicense } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireActivePartnerLicense(req);
  if (!auth.ok) return auth.response;

  const { access, partnerLicenseId } = auth;

  const [license, keys, subTenants] = await Promise.all([
    prisma.partnerLicense.findUnique({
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
    }),
    prisma.tenantLicenseKey.findMany({
      where: { partnerLicenseId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        keyPrefix: true,
        label: true,
        planCode: true,
        maxEmployees: true,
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
      where: {
        parentPartnerOrgId: access.organizationId,
        partnerLicenseId,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        planCode: true,
        maxEmployees: true,
        licenseStatus: true,
        licenseExpiresAt: true,
        createdAt: true,
      },
    }),
  ]);

  if (!license) {
    return NextResponse.json({ error: "Partner license not found" }, { status: 404 });
  }

  return NextResponse.json({
    partnerLicense: {
      ...license,
      remainingSubTenants: Math.max(0, license.maxSubTenants - license.usedSubTenants),
      remainingSeatPool: Math.max(0, license.maxSeatPool - license.allocatedSeats),
    },
    keys,
    subTenants,
  });
}
