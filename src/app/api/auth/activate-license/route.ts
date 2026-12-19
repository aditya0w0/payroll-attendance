import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { LicenseError, redeemTenantLicenseKeyAtomic } from "@/lib/licensing";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

const redeemSchema = z.object({
  licenseKey: z.string().trim().min(8).max(64),
  businessName: z.string().trim().min(2).max(80),
  ownerEmail: z.string().trim().toLowerCase().email(),
  ownerName: z.string().trim().min(2).max(80).optional(),
  password: z.string().min(8).max(128).optional(),
  timezone: z.string().trim().min(3).max(60).optional(),
});

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = redeemSchema.safeParse(body);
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
      mode: "SELF_SERVICE",
      ipAddress: extractTrustedClientIp(req),
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json(
      {
        success: true,
        organization: result.organization,
        ownerEmail: result.owner.email,
        defaultBranch: result.defaultBranch,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof LicenseError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Self-service license redemption error:", err);
    return NextResponse.json({ error: "Failed to redeem license key" }, { status: 500 });
  }
}
