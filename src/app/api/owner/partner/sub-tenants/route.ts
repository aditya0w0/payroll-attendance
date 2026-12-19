import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireActiveLicenseIssuer } from "@/lib/rbac";
import { LicenseError, redeemTenantLicenseKeyAtomic } from "@/lib/licensing";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const provisionSchema = z.object({
  licenseKey: z.string().trim().min(8).max(64),
  businessName: z.string().trim().min(2).max(80),
  ownerEmail: z.string().trim().toLowerCase().email(),
  ownerName: z.string().trim().min(2).max(80).optional(),
  password: z.string().min(8).max(128).optional(),
  timezone: z.string().trim().min(3).max(60).optional(),
});

export async function POST(req: Request) {
  const auth = await requireActiveLicenseIssuer(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = provisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const passwordHash = parsed.data.password
      ? await bcrypt.hash(parsed.data.password, 10)
      : undefined;

    const result = await redeemTenantLicenseKeyAtomic({
      licenseKey: parsed.data.licenseKey,
      businessName: parsed.data.businessName,
      ownerEmail: parsed.data.ownerEmail,
      ownerName: parsed.data.ownerName,
      passwordHash,
      timezone: parsed.data.timezone,
      mode: "PARTNER_PROVISIONED",
      expectedIssuerOrgId: auth.access.organizationId,
      expectedPartnerLicenseId: auth.isPlatformOwner ? null : auth.partnerLicenseId,
      actorUserId: auth.access.userId,
      actorName: auth.access.username,
      ipAddress: extractTrustedClientIp(req),
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json(
      {
        success: true,
        subTenant: result.organization,
        keyPrefix: result.keyPrefix,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof LicenseError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Sub-tenant provision error:", err);
    return NextResponse.json({ error: "Failed to provision sub-tenant" }, { status: 500 });
  }
}
