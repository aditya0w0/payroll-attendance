import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { requireOwnerOrgId } from "@/lib/tenant";
import { activatePartnerLicenseAtomic, LicenseError } from "@/lib/licensing";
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
    const license = await activatePartnerLicenseAtomic({
      organizationId,
      actorUserId: current.user.id,
      actorName: current.user.username,
      activationCode: parsed.data.activationCode,
      ipAddress: extractTrustedClientIp(req),
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json({
      success: true,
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
