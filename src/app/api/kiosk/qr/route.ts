import { NextResponse } from "next/server";
import { getOrCreateActiveQRChallenge } from "@/lib/qr";
import { extractKioskTokenFromRequest, verifyKioskDisplayToken } from "@/lib/kiosk-token";

export const dynamic = "force-dynamic";

/**
 * Dedicated Read-Only Live QR Mirror Endpoint for Dumb Kiosk Displays
 * (Standalone Tablet APK & Web /kiosk Fullscreen Display).
 *
 * Strictly scoped to a revocable KioskDisplayToken — cannot access any admin,
 * employee, payroll, or office configuration endpoints.
 */
export async function GET(req: Request) {
  try {
    const rawToken = extractKioskTokenFromRequest(req);
    if (!rawToken) {
      return NextResponse.json(
        {
          error: "Token Kiosk QR wajib disertakan.",
          code: "KIOSK_TOKEN_REQUIRED",
        },
        { status: 401 }
      );
    }

    const verified = await verifyKioskDisplayToken(rawToken);
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error, code: verified.code },
        { status: verified.status }
      );
    }

    const { kiosk } = verified;
    const url = new URL(req.url);
    const includeDataUrl = url.searchParams.get("includeDataUrl") === "true";
    const now = new Date();

    const challenge = await getOrCreateActiveQRChallenge(kiosk.organizationId, {
      includeDataUrl,
    });

    return NextResponse.json(
      {
        ...challenge,
        consumed: false,
        serverTime: now.toISOString(),
        displayLabel: kiosk.label,
        workspaceLabel: kiosk.workspaceLabel,
        timezone: kiosk.timezone,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("Kiosk QR mirror error:", error);
    return NextResponse.json(
      { error: "Gagal mengambil kode QR aktif." },
      { status: 500 }
    );
  }
}
