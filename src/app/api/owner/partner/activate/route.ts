import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { requireOwnerOrgId } from "@/lib/tenant";
import {
  activatePartnerLicenseAtomic,
  LicenseError,
  upgradeExistingOwnerWithLicenseKeyAtomic,
} from "@/lib/licensing";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const activateSchema = z.object({
  activationCode: z.string().trim().min(8).max(64),
});

export async function POST(req: Request) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = activateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Activation code is required" },
      { status: 400 }
    );
  }

  try {
    const organizationId = await requireOwnerOrgId(current.user);
    const ipAddress = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent");

    // 1. Check if this is a Master Owner handover key or Reseller key (AIRA-XXXX-XXXX-XXXX)
    const keyUpgrade = await upgradeExistingOwnerWithLicenseKeyAtomic({
      organizationId,
      actorUserId: current.user.id,
      actorEmail: current.user.email,
      actorName: current.user.username,
      licenseKey: parsed.data.activationCode,
      ipAddress,
      userAgent,
    });

    if (keyUpgrade) {
      return NextResponse.json({
        success: true,
        upgradedTenantType: keyUpgrade.organization.tenantType,
        partnerLicense: keyUpgrade.partnerLicense
          ? {
              id: keyUpgrade.partnerLicense.id,
              codePrefix: keyUpgrade.partnerLicense.codePrefix,
              status: keyUpgrade.partnerLicense.status,
              maxSubTenants: keyUpgrade.partnerLicense.maxSubTenants,
              usedSubTenants: keyUpgrade.partnerLicense.usedSubTenants,
              maxSeatPool: keyUpgrade.partnerLicense.maxSeatPool,
              allocatedSeats: keyUpgrade.partnerLicense.allocatedSeats,
              expiresAt: keyUpgrade.partnerLicense.expiresAt,
              activatedAt: keyUpgrade.partnerLicense.activatedAt,
            }
          : null,
      });
    }

    // 2. Fallback to legacy PartnerLicense activation code (PART-XXXX-XXXX-XXXX)
    const license = await activatePartnerLicenseAtomic({
      organizationId,
      actorUserId: current.user.id,
      actorName: current.user.username,
      activationCode: parsed.data.activationCode,
      ipAddress,
      userAgent,
    });

    return NextResponse.json({
      success: true,
      upgradedTenantType: "PARTNER",
      partnerLicense: {
        id: license.id,
        codePrefix: license.codePrefix,
        status: license.status,
        maxSubTenants: license.maxSubTenants,
        usedSubTenants: license.usedSubTenants,
        maxSeatPool: license.maxSeatPool,
        allocatedSeats: license.allocatedSeats,
        expiresAt: license.expiresAt,
        activatedAt: license.activatedAt,
      },
    });
  } catch (err: any) {
    if (err instanceof LicenseError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Partner activation error:", err);
    return NextResponse.json({ error: "Failed to activate partner license" }, { status: 500 });
  }
}
