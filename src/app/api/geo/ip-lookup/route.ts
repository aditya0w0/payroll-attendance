import net from "node:net";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { extractTrustedClientIp, isPrivateOrReservedIp } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const current = await getCurrentUser(req);
  if (!current) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(req.url);
    const paramIp = searchParams.get("ip")?.trim() || "";

    // Strict IP validation via Node's net.isIP() to prevent URL path/query injection
    const sanitizedParamIp = paramIp && net.isIP(paramIp) !== 0 ? paramIp : null;
    const clientIp = sanitizedParamIp || extractTrustedClientIp(req);

    // Block loopback, RFC1918 (10/8, 172.16/12, 192.168/16), link-local (169.254/16), CGNAT, and IPv6 private ranges
    const targetIp = isPrivateOrReservedIp(clientIp) ? "" : encodeURIComponent(clientIp);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const res = await fetch(`http://ip-api.com/json/${targetIp}?fields=status,message,country,countryCode,regionName,city,lat,lon,timezone,isp,query`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json({
        ip: clientIp,
        city: "Jakarta",
        region: "DKI Jakarta",
        country: "Indonesia",
        latitude: -6.2088,
        longitude: 106.8456,
        isFallback: true,
      });
    }

    const data = await res.json();
    if (data.status !== "success") {
      return NextResponse.json({
        ip: clientIp,
        city: "Jakarta",
        region: "DKI Jakarta",
        country: "Indonesia",
        latitude: -6.2088,
        longitude: 106.8456,
        isFallback: true,
      });
    }

    return NextResponse.json({
      ip: data.query || clientIp,
      city: data.city,
      region: data.regionName,
      country: data.country,
      latitude: data.lat,
      longitude: data.lon,
      isp: data.isp,
      isFallback: false,
    });
  } catch (error: any) {
    console.error("IP lookup error:", error?.message);
    return NextResponse.json({
      city: "Jakarta",
      region: "DKI Jakarta",
      country: "Indonesia",
      latitude: -6.2088,
      longitude: 106.8456,
      isFallback: true,
    });
  }
}
