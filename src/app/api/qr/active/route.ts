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
    const current = await getCurrentUser(req, { lean: true });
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

    const url = new URL(req.url);
    const includeDataUrl = url.searchParams.get("includeDataUrl") === "true";

    // Run Kiosk WAN IP auto-sync in parallel with QR token lookup/minting (1 RTT instead of 2)
    const syncKioskIp = async () => {
      try {
        const kioskIp = extractTrustedClientIp(req);
        const isLoopback =
          !kioskIp ||
          kioskIp === "127.0.0.1" ||
          kioskIp === "::1" ||
          kioskIp === "localhost" ||
          kioskIp.startsWith("fe80::");
        if (isLoopback) return;

        const orgId = current.user.organizationId;
        const officeConfig = await prisma.officeConfig.findFirst({
          where: orgId ? { organizationId: orgId } : undefined,
          orderBy: { updatedAt: "desc" },
          select: { id: true, autoSyncIp: true, officePublicIp: true },
        });
        if (officeConfig?.autoSyncIp) {
          const mergedIpList = mergePrimaryAutoSyncIp(officeConfig.officePublicIp, kioskIp);
          if (mergedIpList) {
            await prisma.officeConfig.update({
              where: { id: officeConfig.id },
              data: { officePublicIp: mergedIpList },
            });
          }
        }
      } catch (ipSyncErr) {
        console.warn("Kiosk WAN IP auto-sync error:", ipSyncErr);
      }
    };

    const [, challenge] = await Promise.all([
      syncKioskIp(),
      getOrCreateActiveQRChallenge(current.user.organizationId, { includeDataUrl }),
    ]);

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
