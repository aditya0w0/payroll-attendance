import { NextResponse } from "next/server";
import { getOrCreateActiveQRChallenge } from "@/lib/qr";
import { getCurrentUser } from "@/lib/auth";
import { checkOrganizationLicense, resolveAdminAccessForUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const now = new Date();

    // Anti-Cheating & Defense-in-Depth:
    // Only authenticated OWNER or delegated MANAGER kiosk sessions may retrieve active dynamic QR tokens.
    // Unauthenticated callers and EMPLOYEE sessions are strictly blocked.
    const current = await getCurrentUser(req, { lean: true });
    if (!current) {
      return NextResponse.json(
        { error: "Unauthorized. Kiosk requires an active Owner session." },
        { status: 401 }
      );
    }
    if (current.user.role !== "OWNER" && current.user.role !== "MANAGER") {
      return NextResponse.json(
        { error: "Presensi hanya dapat dilakukan dengan memindai kode QR fisik pada monitor kantor." },
        { status: 403 }
      );
    }
    if (current.user.role === "MANAGER") {
      const access = await resolveAdminAccessForUser(current.user);
      if (!access || !access.permissions.includes("DASHBOARD_VIEW")) {
        return NextResponse.json(
          { error: "Akses terminal QR tidak diizinkan." },
          { status: 403 }
        );
      }
    }

    const licenseCheck = await checkOrganizationLicense(current.user.organizationId);
    if (!licenseCheck.ok) {
      return NextResponse.json(
        { error: licenseCheck.message, code: `LICENSE_${licenseCheck.status}` },
        { status: 403 }
      );
    }

    const url = new URL(req.url);
    const includeDataUrl = url.searchParams.get("includeDataUrl") === "true";

    // Kiosk WAN IP is synced by the Desktop Admin 15-minute background daemon;
    // keep /api/qr/active ultra-lean (no extra officeConfig DB query per QR poll).
    const challenge = await getOrCreateActiveQRChallenge(current.user.organizationId, {
      includeDataUrl,
    });

    return NextResponse.json(
      {
        ...challenge,
        consumed: false,
        serverTime: now.toISOString(),
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error: any) {
    console.error("QR challenge generator error:", error);
    return NextResponse.json({ error: "Failed to generate dynamic QR challenge" }, { status: 500 });
  }
}
