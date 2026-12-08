import { NextResponse } from "next/server";
import { getOrCreateActiveQRChallenge } from "@/lib/qr";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { mergePrimaryAutoSyncIp } from "@/lib/wifi-bssid";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const now = new Date();

    // Anti-Cheating & Defense-in-Depth:
    // Only authenticated OWNER kiosk sessions may retrieve active dynamic QR challenge tokens.
    // Unauthenticated callers and EMPLOYEE sessions are strictly blocked.
    const current = await getCurrentUser(req);
    if (!current) {
      return NextResponse.json(
        { error: "Unauthorized. Kiosk requires an active Owner session." },
        { status: 401 }
      );
    }
    if (current.user.role !== "OWNER") {
      return NextResponse.json(
        { error: "Presensi hanya dapat dilakukan dengan memindai kode QR fisik pada monitor kantor." },
        { status: 403 }
      );
    }

    // Dynamic ISP Public IP Auto-Sync via Kiosk Heartbeat
    // When an authenticated OWNER session polls GET /api/qr/active from the workplace WiFi:
    try {
      if (current && current.user.role === "OWNER") {
        const kioskIp = extractTrustedClientIp(req);

        const isLoopback =
          !kioskIp ||
          kioskIp === "127.0.0.1" ||
          kioskIp === "::1" ||
          kioskIp === "localhost" ||
          kioskIp.startsWith("fe80::");

        if (!isLoopback) {
          const orgId = current.user.organizationId;
          const officeConfig = await prisma.officeConfig.findFirst({
            where: orgId ? { organizationId: orgId } : undefined,
            orderBy: { updatedAt: "desc" },
          });

          if (officeConfig && officeConfig.autoSyncIp) {
            const mergedIpList = mergePrimaryAutoSyncIp(officeConfig.officePublicIp, kioskIp);
            if (mergedIpList) {
              await prisma.officeConfig.update({
                where: { id: officeConfig.id },
                data: { officePublicIp: mergedIpList },
              });
            }
          }
        }
      }
    } catch (ipSyncErr) {
      console.warn("Kiosk WAN IP auto-sync error:", ipSyncErr);
    }

    const challenge = await getOrCreateActiveQRChallenge(current.user.organizationId);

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
