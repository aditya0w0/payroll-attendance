import net from "node:net";

const IPV4_MAPPED_PREFIX = /^::ffff:/i;

function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(IPV4_MAPPED_PREFIX, "");
  if (!cleaned || cleaned.length > 45) return null;
  return net.isIP(cleaned) !== 0 ? cleaned : null;
}

/**
 * Checks whether an IPv4 or IPv6 address is loopback, private, link-local, or reserved.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return true;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
    if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  const lower = normalized.toLowerCase();
  return (
    lower === "::1" ||
    lower === "::" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  );
}

/**
 * Extracts the real client IP while defending against header spoofing.
 *
 * - `cf-connecting-ip` is ONLY trusted when `TRUST_CLOUDFLARE_HEADERS=true`
 *   (otherwise clients on Vercel/non-Cloudflare hosts can forge it).
 * - Platform-overwritten headers (`x-vercel-forwarded-for`, `x-real-ip`) take priority.
 * - For `x-forwarded-for`, the RIGHTMOST valid hop is used (appended by the edge proxy).
 */
export function extractTrustedClientIp(req: Request): string {
  if (process.env.TRUST_CLOUDFLARE_HEADERS === "true") {
    const cfIp = normalizeIp(req.headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  const vercelFwd = req.headers.get("x-vercel-forwarded-for");
  if (vercelFwd) {
    const parts = vercelFwd.split(",").map((p) => normalizeIp(p)).filter(Boolean) as string[];
    if (parts.length > 0) return parts[parts.length - 1];
  }

  const realIp = normalizeIp(req.headers.get("x-real-ip"));
  if (realIp) return realIp;

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((p) => normalizeIp(p)).filter(Boolean) as string[];
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }

  return "127.0.0.1";
}
