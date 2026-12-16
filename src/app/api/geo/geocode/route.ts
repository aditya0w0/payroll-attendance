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

    const cacheKey = query.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return NextResponse.json(
        { results: cached.data },
        { headers: { "Cache-Control": "private, max-age=86400" } }
      );
    }

    let formatted = await queryNominatim(query);
    if (formatted.length === 0) {
      const normalized = normalizeIndonesianPlaceQuery(query);
      if (normalized && normalized.toLowerCase() !== query.toLowerCase()) {
        formatted = await queryNominatim(normalized);
      }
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
