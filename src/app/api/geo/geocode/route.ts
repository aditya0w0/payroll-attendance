import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Lightweight bounded cache to minimize external Nominatim calls
const geocodeCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CACHE_ENTRIES = 500;

const ID_ADMIN_NORMALIZERS: Array<[RegExp, string]> = [
  [/\bSpecial Capital Region of Jakarta\b/gi, "Jakarta"],
  [/\bSpecial Region of Yogyakarta\b/gi, "Yogyakarta"],
  [/\bCentral Java\b/gi, "Jawa Tengah"],
  [/\bWest Java\b/gi, "Jawa Barat"],
  [/\bEast Java\b/gi, "Jawa Timur"],
  [/\bNorth Sumatra\b/gi, "Sumatera Utara"],
  [/\bWest Sumatra\b/gi, "Sumatera Barat"],
  [/\bSouth Sumatra\b/gi, "Sumatera Selatan"],
  [/\bRegency\b/gi, ""],
];

function normalizeIndonesianPlaceQuery(input: string): string {
  let out = input;
  for (const [re, rep] of ID_ADMIN_NORMALIZERS) {
    out = out.replace(re, rep);
  }
  return out
    .split(",")
    .map((s) => s.trim().replace(/\s{2,}/g, " "))
    .filter(Boolean)
    .join(", ");
}

async function queryNominatim(q: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      q
    )}&limit=5&countrycodes=id&addressdetails=1`;

    const res = await fetch(nominatimUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "PayrollAttendanceApp/1.0 (anti-cheat-geofence)",
        "Accept-Language": "id,en;q=0.8",
      },
    });
    if (!res.ok) return [];
    const rawResults = await res.json();
    return (rawResults || []).map((item: any) => ({
      displayName: item.display_name,
      name: item.name || item.display_name.split(",")[0],
      latitude: parseFloat(item.lat),
      longitude: parseFloat(item.lon),
      type: item.type,
      importance: item.importance,
    }));
  } finally {
    clearTimeout(timeout);
  }
}

function isAllowedGoogleMapsHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "maps.app.goo.gl" || host === "goo.gl" || host === "g.page") {
    return true;
  }
  // Allow google.<tld> / www.google.<tld> / maps.google.<tld> / m.google.<tld> / consent.google.<tld>
  return /^(?:(?:www|maps|m|consent)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i.test(
    host
  );
}

function extractCoordsFromMapsText(text: string): { latitude: number; longitude: number } | null {
  const match =
    text.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) ||
    text.match(/%213d(-?\d{1,2}\.\d+)%214d(-?\d{1,3}\.\d+)/i) ||
    text.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ||
    text.match(/[?&](?:q|ll|query|center)=(?:loc:)?(-?\d{1,2}\.\d+)[,+\s]+(-?\d{1,3}\.\d+)/i) ||
    text.match(/\/(?:place|search)\/(-?\d{1,2}\.\d+),\s*\+?(-?\d{1,3}\.\d+)/) ||
    text.match(/(?:center|ll)=(-?\d{1,2}\.\d+)(?:%2C|%252C|,)(-?\d{1,3}\.\d+)/i) ||
    text.match(/\[null,null,(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)\]/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lng = parseFloat(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
}

function extractCandidateMapsUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  const explicit = trimmed.match(/https?:\/\/[^\s<>]+/i);
  const schemeless = !explicit
    ? trimmed.match(
        /\b((?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|maps\.google\.[a-z.]+|(?:www\.)?google\.[a-z.]+\/maps)\/[^\s<>]*)/i
      )
    : null;
  const rawUrl = explicit ? explicit[0] : schemeless ? `https://${schemeless[1]}` : null;
  if (!rawUrl) return null;
  return rawUrl.replace(/[.,);\]>"']+$/, "");
}

async function resolveGoogleMapsUrl(rawInput: string) {
  const candidateUrl = extractCandidateMapsUrl(rawInput);
  if (!candidateUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!isAllowedGoogleMapsHost(host)) return null;
  if (host === "goo.gl" && !parsed.pathname.toLowerCase().startsWith("/maps")) return null;

  // Fast path: coordinates already in URL
  const inline = extractCoordsFromMapsText(parsed.toString());
  if (inline) {
    return [
      {
        displayName: `Google Maps (${inline.latitude}, ${inline.longitude})`,
        name: "Google Maps Pin",
        latitude: inline.latitude,
        longitude: inline.longitude,
        type: "google_maps_link",
        importance: 1,
      },
    ];
  }

  // Follow redirects safely on allowlisted Google Maps hosts (including consent.google.com continue URLs)
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ZulkanGeocoder/1.0)",
        "Accept-Language": "id,en;q=0.8",
      },
    });
    const finalUrl = res.url || "";
    let finalParsed: URL;
    try {
      finalParsed = new URL(finalUrl);
      if (!isAllowedGoogleMapsHost(finalParsed.hostname)) return null;
    } catch {
      return null;
    }

    // If redirected to consent.google.com, inspect its `continue` target URL first
    const continueParam = finalParsed.searchParams.get("continue");
    let coords =
      extractCoordsFromMapsText(finalUrl) ||
      (continueParam ? extractCoordsFromMapsText(continueParam) : null);

    if (!coords) {
      const html = (await res.text()).slice(0, 150_000);
      coords = extractCoordsFromMapsText(html);
    }
    if (!coords) return null;

    return [
      {
        displayName: `Google Maps (${coords.latitude}, ${coords.longitude})`,
        name: "Google Maps Pin",
        latitude: coords.latitude,
        longitude: coords.longitude,
        type: "google_maps_link",
        importance: 1,
      },
    ];
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(req: Request) {
  const current = await getCurrentUser(req, { lean: true });
  if (!current) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q")?.trim();

    if (!query || query.length < 2) {
      return NextResponse.json({ error: "Query parameter 'q' must be at least 2 characters" }, { status: 400 });
    }

    // Preserve exact case for URLs (maps.app.goo.gl Base62 IDs are case-sensitive)
    const candidateMapsUrl = extractCandidateMapsUrl(query);
    const isUrlQuery = Boolean(candidateMapsUrl || /https?:\/\//i.test(query));
    const cacheKey = isUrlQuery ? `url:${candidateMapsUrl ?? query}` : query.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return NextResponse.json(
        { results: cached.data },
        { headers: { "Cache-Control": "private, max-age=86400" } }
      );
    }

    if (isUrlQuery) {
      const mapsResolved = await resolveGoogleMapsUrl(query);
      if (mapsResolved && mapsResolved.length > 0) {
        if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = geocodeCache.keys().next().value;
          if (oldestKey !== undefined) geocodeCache.delete(oldestKey);
        }
        geocodeCache.set(cacheKey, { data: mapsResolved, timestamp: Date.now() });
        return NextResponse.json(
          { results: mapsResolved },
          { headers: { "Cache-Control": "private, max-age=86400" } }
        );
      }
      // Never cache failed/empty URL resolutions or pass raw URLs to Nominatim
      return NextResponse.json(
        { results: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    let formatted = await queryNominatim(query);
    if (formatted.length === 0) {
      const normalized = normalizeIndonesianPlaceQuery(query);
      if (normalized && normalized.toLowerCase() !== query.toLowerCase()) {
        formatted = await queryNominatim(normalized);
      }
    }

    if (formatted.length === 0) {
      return NextResponse.json(
        { results: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = geocodeCache.keys().next().value;
      if (oldestKey !== undefined) geocodeCache.delete(oldestKey);
    }
    geocodeCache.set(cacheKey, { data: formatted, timestamp: Date.now() });

    return NextResponse.json(
      { results: formatted },
      { headers: { "Cache-Control": "private, max-age=86400" } }
    );
  } catch (error: any) {
    console.error("Geocode API error:", error?.message);
    return NextResponse.json({ results: [], error: "Gagal mencari alamat" }, { status: 500 });
  }
}
