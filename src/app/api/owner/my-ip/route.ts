import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { extractTrustedClientIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current || current.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner authorization required" }, { status: 403 });
  }

  // Uses the exact same edge-IP extractor as /api/qr/scan so stored Wi-Fi IPs always match Vercel Edge
  const clientIp = extractTrustedClientIp(req);
  return NextResponse.json({ ip: clientIp });
}
