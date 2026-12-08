/**
 * Native Wi-Fi Hardware BSSID & Office Network IP Allowlist Utilities
 *
 * - Supports comma-separated IPv4/IPv6 WAN IP allowlists (for dual-stack & Ethernet LAN + backup ISP offices)
 * - Normalizes Wi-Fi Access Point hardware MAC addresses (BSSIDs), including unpadded iOS hex octets
 *   (e.g. "a:b:c:1:2:3" -> "0a:0b:0c:01:02:03") and strips OS privacy placeholder MACs
 *   (e.g. Android's "02:00:00:00:00:00" when location permission is denied).
 */

const PLACEHOLDER_BSSIDS = new Set([
  "00:00:00:00:00:00",
  "02:00:00:00:00:00",
  "ff:ff:ff:ff:ff:ff",
]);

export function normalizeBssid(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/-/g, ":");
  if (!cleaned) return null;

  const parts = cleaned.split(":");
  if (parts.length !== 6) return null;

  const padded: string[] = [];
  for (const octet of parts) {
    if (!/^[0-9a-f]{1,2}$/.test(octet)) return null;
    padded.push(octet.padStart(2, "0"));
  }

  const normalized = padded.join(":");
  if (PLACEHOLDER_BSSIDS.has(normalized)) return null;
  return normalized;
}

export function parseBssidList(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== "string") return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of raw.split(/[,;\n]+/)) {
    const normalized = normalizeBssid(entry);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function formatBssidList(raw: string | null | undefined): string | null {
  const list = parseBssidList(raw);
  return list.length > 0 ? list.join(", ") : null;
}

export function normalizeIpEntry(raw: string | null | undefined): string {
  return (raw || "").trim().replace(/^::ffff:/i, "").toLowerCase();
}

export function parseIpList(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== "string") return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of raw.split(/[,;\n]+/)) {
    const normalized = normalizeIpEntry(entry);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function formatIpList(raw: string | null | undefined): string | null {
  const list = parseIpList(raw);
  return list.length > 0 ? list.join(", ") : null;
}

/**
 * Safely updates an office's WAN IP allowlist during Kiosk autoSyncIp without
 * clobbering secondary backup ISP or dual-stack IPv4/IPv6 entries.
 * Returns null if kioskIp is already present (no update needed).
 */
export function mergePrimaryAutoSyncIp(
  existingRaw: string | null | undefined,
  kioskIpRaw: string
): string | null {
  const kioskIp = normalizeIpEntry(kioskIpRaw);
  if (!kioskIp) return null;

  const existing = parseIpList(existingRaw);
  if (existing.includes(kioskIp)) return null;
  if (existing.length === 0) return kioskIp;

  const isKioskIpv6 = kioskIp.includes(":");
  const sameFamilyIdx = existing.findIndex((ip) => ip.includes(":") === isKioskIpv6);
  if (sameFamilyIdx >= 0) {
    const updated = [...existing];
    updated[sameFamilyIdx] = kioskIp;
    return updated.join(", ");
  }

  return [...existing, kioskIp].join(", ");
}
