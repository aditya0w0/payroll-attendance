export const MAX_ACCEPTABLE_DESKTOP_ACCURACY_METERS = 150;

export interface DetectedLocationPayload {
  latitude: number;
  longitude: number;
  label?: string | null;
  accuracyMeters?: number | null;
  source?: "corelocation" | "winrt" | "ip" | string;
  positionSource?: "satellite" | "wifi" | "cellular" | "ip" | "default" | "obfuscated" | string | null;
  denied?: boolean | null;
}

export interface BrowserCoords {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface LocationResolutionResult {
  action: "apply" | "pan_only" | "keep_pin" | "error";
  coords?: { latitude: number; longitude: number };
  zoom?: number;
  notice: {
    tone: "accurate" | "warning";
    text: string;
  };
}

const OLC_ALPHABET = "23456789CFGHJMPQRVWX";
const OLC_BASE = 20;
const OLC_PAIR_RES = [20, 1, 0.05, 0.0025, 0.000125] as const;
const OLC_GRID_ROWS = 5;
const OLC_GRID_COLS = 4;

const ID_GEO_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bSpecial Capital Region of Jakarta\b/gi, "Jakarta"],
  [/\bSpecial Region of Yogyakarta\b/gi, "Yogyakarta"],
  [/\bCentral Java\b/gi, "Jawa Tengah"],
  [/\bWest Java\b/gi, "Jawa Barat"],
  [/\bEast Java\b/gi, "Jawa Timur"],
  [/\bNorth Sumatra\b/gi, "Sumatera Utara"],
  [/\bWest Sumatra\b/gi, "Sumatera Barat"],
  [/\bSouth Sumatra\b/gi, "Sumatera Selatan"],
  [/\bCentral Kalimantan\b/gi, "Kalimantan Tengah"],
  [/\bWest Kalimantan\b/gi, "Kalimantan Barat"],
  [/\bEast Kalimantan\b/gi, "Kalimantan Timur"],
  [/\bSouth Kalimantan\b/gi, "Kalimantan Selatan"],
  [/\bNorth Kalimantan\b/gi, "Kalimantan Utara"],
  [/\bSouth Sulawesi\b/gi, "Sulawesi Selatan"],
  [/\bNorth Sulawesi\b/gi, "Sulawesi Utara"],
  [/\bCentral Sulawesi\b/gi, "Sulawesi Tengah"],
  [/\bSoutheast Sulawesi\b/gi, "Sulawesi Tenggara"],
  [/\bWest Sulawesi\b/gi, "Sulawesi Barat"],
  [/\bWest Nusa Tenggara\b/gi, "Nusa Tenggara Barat"],
  [/\bEast Nusa Tenggara\b/gi, "Nusa Tenggara Timur"],
  [/\bRegency\b/gi, ""],
  [/\bCity\b/gi, ""],
];

export interface ParsedPlusCode {
  code: string;
  isFull: boolean;
  locality: string;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/**
 * Decodes a full Open Location Code (Google Plus Code, e.g. `6P5F3MC5+X7` or `6P5F3MC5+X79`)
 * into its center `{ latitude, longitude }` using Google's open OLC specification.
 */
export function decodePlusCode(rawCode: string): { latitude: number; longitude: number } | null {
  const upper = rawCode.trim().toUpperCase();
  const plusIdx = upper.indexOf("+");
  if (plusIdx !== 8) return null;

  const clean = upper.replace("+", "");
  if (clean.length < 8) return null;

  let latLo = 0;
  let lngLo = 0;
  let latRes = 20;
  let lngRes = 20;

  const pairCount = Math.min(clean.length, 10);
  for (let i = 0; i < pairCount; i += 2) {
    const latChar = clean[i];
    const lngChar = clean[i + 1];
    if (latChar === "0" && lngChar === "0") break;
    const latVal = OLC_ALPHABET.indexOf(latChar);
    const lngVal = OLC_ALPHABET.indexOf(lngChar);
    if (latVal < 0 || lngVal < 0) return null;
    const step = OLC_PAIR_RES[i / 2];
    latLo += latVal * step;
    lngLo += lngVal * step;
    latRes = step;
    lngRes = step;
  }

  for (let i = 10; i < Math.min(clean.length, 15); i++) {
    const digit = OLC_ALPHABET.indexOf(clean[i]);
    if (digit < 0) return null;
    latRes /= OLC_GRID_ROWS;
    lngRes /= OLC_GRID_COLS;
    const row = Math.floor(digit / OLC_GRID_COLS);
    const col = digit % OLC_GRID_COLS;
    latLo += row * latRes;
    lngLo += col * lngRes;
  }

  const lat = latLo + latRes / 2 - 90;
  const lng = lngLo + lngRes / 2 - 180;
  if (!isValidLatLng(lat, lng)) return null;
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
}

function encodePlusCodePrefix(latitude: number, longitude: number, prefixLength: number): string {
  const clampedLat = Math.max(-90, Math.min(90 - 1e-6, latitude));
  let normLng = longitude;
  while (normLng < -180) normLng += 360;
  while (normLng >= 180) normLng -= 360;

  let latVal = Math.floor((clampedLat + 90) * 8000);
  let lngVal = Math.floor((normLng + 180) * 8000);

  const chars: string[] = new Array(10);
  for (let i = 4; i >= 0; i--) {
    chars[i * 2] = OLC_ALPHABET[latVal % OLC_BASE];
    chars[i * 2 + 1] = OLC_ALPHABET[lngVal % OLC_BASE];
    latVal = Math.floor(latVal / OLC_BASE);
    lngVal = Math.floor(lngVal / OLC_BASE);
  }
  return chars.slice(0, prefixLength).join("");
}

/**
 * Recovers a short Google Plus Code (e.g. `3MC5+X7`) relative to a reference coordinate
 * (within ±0.5° / ~55km for 4+2 short codes) and decodes its exact ~14m rooftop center.
 */
export function recoverShortPlusCode(
  shortCode: string,
  refLatitude: number,
  refLongitude: number
): { latitude: number; longitude: number } | null {
  if (!isValidLatLng(refLatitude, refLongitude)) return null;
  const upper = shortCode.trim().toUpperCase();
  const plusIdx = upper.indexOf("+");
  if (plusIdx < 2 || plusIdx >= 8 || plusIdx % 2 !== 0) return null;

  const paddingLen = 8 - plusIdx;
  const prefix = encodePlusCodePrefix(refLatitude, refLongitude, paddingLen);
  const fullCode = `${prefix}${upper}`;
  const decoded = decodePlusCode(fullCode);
  if (!decoded) return null;

  const resolution = Math.pow(OLC_BASE, 2 - paddingLen / 2);
  const halfRes = resolution / 2;
  let lat = decoded.latitude;
  let lng = decoded.longitude;

  if (refLatitude + halfRes < lat && lat - resolution >= -90) {
    lat -= resolution;
  } else if (refLatitude - halfRes > lat && lat + resolution <= 90) {
    lat += resolution;
  }

  if (refLongitude + halfRes < lng) {
    lng -= resolution;
  } else if (refLongitude - halfRes > lng) {
    lng += resolution;
  }

  if (!isValidLatLng(lat, lng)) return null;
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
}

/**
 * Extracts a Google Plus Code (full or short) and optional trailing locality text.
 * Examples:
 * - `3MC5+X7 Kertijayan, Pekalongan Regency, Central Java` -> `{ code: "3MC5+X7", isFull: false, locality: "Kertijayan, Pekalongan Regency, Central Java" }`
 * - `6P5F3MC5+X7` -> `{ code: "6P5F3MC5+X7", isFull: true, locality: "" }`
 */
export function parsePlusCodeQuery(input: string): ParsedPlusCode | null {
  const trimmed = input.trim();
  const match = trimmed.match(/(?:^|[\s,(])([23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,5})(?:$|[\s,)])/i);
  if (!match) return null;

  const code = match[1].toUpperCase();
  const plusIdx = code.indexOf("+");
  if (plusIdx !== 2 && plusIdx !== 4 && plusIdx !== 6 && plusIdx !== 8) return null;

  const locality = trimmed
    .replace(match[1], "")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .replace(/\s{2,}/g, " ");

  return {
    code,
    isFull: plusIdx === 8,
    locality,
  };
}

/**
 * Builds progressive locality queries so Nominatim still resolves Google Maps English
 * administrative suffixes like `Kertijayan, Pekalongan Regency, Central Java`.
 */
export function buildLocalitySearchCandidates(locality: string): string[] {
  const raw = locality.trim();
  if (!raw) return [];

  let normalized = raw;
  for (const [pattern, replacement] of ID_GEO_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  normalized = normalized
    .split(",")
    .map((s) => s.trim().replace(/\s{2,}/g, " "))
    .filter(Boolean)
    .join(", ");

  const candidates: string[] = [];
  const push = (q: string) => {
    const clean = q.trim();
    if (clean.length >= 2 && !candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  };

  push(normalized);
  push(raw);

  const parts = normalized
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    push(parts.slice(i).join(", "));
  }
  if (parts.length >= 2) {
    push(parts[1]);
  }
  return candidates;
}

function parseDmsCoordinates(input: string): { latitude: number; longitude: number } | null {
  const dmsRegex =
    /(\d{1,2})\s*°\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″]|'')?\s*([NS])[\s,]+(\d{1,3})\s*°\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″]|'')?\s*([EW])/i;
  const m = input.match(dmsRegex);
  if (!m) return null;

  const latDeg = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
  const lngDeg = parseFloat(m[5]) + parseFloat(m[6]) / 60 + parseFloat(m[7]) / 3600;
  const lat = m[4].toUpperCase() === "S" ? -latDeg : latDeg;
  const lng = m[8].toUpperCase() === "W" ? -lngDeg : lngDeg;
  if (!isValidLatLng(lat, lng)) return null;
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
}

export function extractGoogleMapsUrl(input: string): string | null {
  const trimmed = input.trim();
  const explicit = trimmed.match(
    /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|maps\.google\.[a-z.]+|(?:www\.|m\.)?google\.[a-z.]+\/maps)[^\s<>]*/i
  );
  if (explicit) {
    return explicit[0].replace(/[.,);\]>"']+$/, "");
  }
  const schemeless = trimmed.match(
    /\b((?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|maps\.google\.[a-z.]+|(?:www\.|m\.)?google\.[a-z.]+\/maps)\/[^\s<>]*)/i
  );
  if (schemeless) {
    return `https://${schemeless[1].replace(/[.,);\]>"']+$/, "")}`;
  }
  return null;
}

export function isGoogleMapsUrl(input: string): boolean {
  return extractGoogleMapsUrl(input) !== null;
}

export function parseDirectCoordinates(
  input: string
): { latitude: number; longitude: number } | null {
  const trimmed = input.trim();

  // 1. Google Maps exact pin (!3dLAT!4dLNG) takes precedence over camera viewport (@LAT,LNG)
  const match =
    trimmed.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) ||
    trimmed.match(/%213d(-?\d{1,2}\.\d+)%214d(-?\d{1,3}\.\d+)/i) ||
    trimmed.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ||
    trimmed.match(/[?&](?:q|ll|query|center)=(?:loc:)?(-?\d{1,2}\.\d+)[,+\s]+(-?\d{1,3}\.\d+)/i) ||
    trimmed.match(/\/(?:place|search)\/(-?\d{1,2}\.\d+),\s*\+?(-?\d{1,3}\.\d+)/) ||
    trimmed.match(/^\(?\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\)?$/) ||
    trimmed.match(/^\(?\s*(-?\d{1,2}\.\d+)\s+(-?\d{1,3}\.\d+)\s*\)?$/);

  if (match) {
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    if (isValidLatLng(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
    }
    return null;
  }

  // 2. Google Maps DMS format (e.g. 6°55'39.2"S 109°39'29.5"E)
  const dms = parseDmsCoordinates(trimmed);
  if (dms) return dms;

  // 3. Full Open Location Code / Google Plus Code (e.g. 6P5F3MC5+X7)
  const plus = parsePlusCodeQuery(trimmed);
  if (plus?.isFull) {
    return decodePlusCode(plus.code);
  }

  return null;
}

/**
 * Resolves a Search & Lock query supporting:
 * - Direct coordinates, DMS, Google Maps URLs, and Full Plus Codes
 * - Short Google Maps links (maps.app.goo.gl, goo.gl/maps, g.page) via server-side redirect resolver
 * - Short Google Plus Codes + locality (e.g. `3MC5+X7 Kertijayan, Pekalongan Regency, Central Java`)
 * - Standard street/landmark geocoding with English-Indonesian fallback normalization
 */
export async function resolveSearchLocation(params: {
  query: string;
  currentPin: { latitude: number; longitude: number };
  cachedResults?: Array<{ displayName: string; name: string; latitude: number; longitude: number }>;
  searchPlaces: (
    q: string
  ) => Promise<Array<{ displayName: string; name: string; latitude: number; longitude: number }>>;
}): Promise<{
  coords: { latitude: number; longitude: number };
  label?: string;
  zoom: number;
  noticeText: string;
} | null> {
  const q = params.query.trim();
  if (q.length < 2) return null;

  const direct = parseDirectCoordinates(q);
  if (direct) {
    return {
      coords: direct,
      zoom: 18,
      noticeText: `Koordinat dikunci tepat: ${direct.latitude}, ${direct.longitude}`,
    };
  }

  // Pass pasted Google Maps URLs (including mobile Share text or schemeless short links) directly to /api/geo/geocode
  const extractedUrl = extractGoogleMapsUrl(q);
  if (extractedUrl || /https?:\/\//i.test(q)) {
    const targetQuery = extractedUrl ?? q;
    const hits = await params.searchPlaces(targetQuery).catch(() => []);
    if (hits.length > 0) {
      const best = hits[0];
      const coords = {
        latitude: Number(best.latitude.toFixed(6)),
        longitude: Number(best.longitude.toFixed(6)),
      };
      return {
        coords,
        label: best.displayName || `${coords.latitude}, ${coords.longitude}`,
        zoom: 18,
        noticeText: `Link Google Maps berhasil diekstrak: ${coords.latitude}, ${coords.longitude}`,
      };
    }
    return null;
  }

  const plus = parsePlusCodeQuery(q);
  if (plus && !plus.isFull) {
    let refLat = params.currentPin.latitude;
    let refLng = params.currentPin.longitude;
    let resolvedArea = "";

    if (plus.locality) {
      const candidates = buildLocalitySearchCandidates(plus.locality);
      for (const candidate of candidates) {
        const hits = await params.searchPlaces(candidate).catch(() => []);
        if (hits.length > 0) {
          refLat = hits[0].latitude;
          refLng = hits[0].longitude;
          resolvedArea = hits[0].name || plus.locality;
          break;
        }
      }
    }

    const recovered = recoverShortPlusCode(plus.code, refLat, refLng);
    if (recovered) {
      return {
        coords: recovered,
        label: plus.locality ? `${plus.code} ${plus.locality}` : plus.code,
        zoom: 18,
        noticeText: `Plus Code Google Maps (${plus.code}${resolvedArea ? ` · ${resolvedArea}` : ""}) dikunci tepat: ${recovered.latitude}, ${recovered.longitude}`,
      };
    }
  }

  const candidates = buildLocalitySearchCandidates(q);
  if (params.cachedResults && params.cachedResults.length > 0) {
    const best = params.cachedResults[0];
    const coords = {
      latitude: Number(best.latitude.toFixed(6)),
      longitude: Number(best.longitude.toFixed(6)),
    };
    return {
      coords,
      label: best.name || best.displayName,
      zoom: 17,
      noticeText: `Lokasi dikunci: ${best.name || best.displayName} (${coords.latitude}, ${coords.longitude})`,
    };
  }

  for (const candidate of candidates.length > 0 ? candidates : [q]) {
    const hits = await params.searchPlaces(candidate).catch(() => []);
    if (hits.length > 0) {
      const best = hits[0];
      const coords = {
        latitude: Number(best.latitude.toFixed(6)),
        longitude: Number(best.longitude.toFixed(6)),
      };
      return {
        coords,
        label: best.name || best.displayName,
        zoom: 17,
        noticeText: `Lokasi dikunci: ${best.name || best.displayName} (${coords.latitude}, ${coords.longitude})`,
      };
    }
  }

  return null;
}

/**
 * Resolves a Desktop OS / browser / IP location reading into an explicit UI action.
 * Critical invariant: coarse OS fixes (>150m) and ISP IP estimates MUST NEVER return
 * `action: "apply"`, preventing auto-save from overwriting a valid office pin in DB.
 */
export async function resolveDesktopLocationFix(params: {
  detected: DetectedLocationPayload;
  tryBrowserGeolocation: () => Promise<BrowserCoords | null>;
  isWindows: boolean;
}): Promise<LocationResolutionResult> {
  const { detected, tryBrowserGeolocation, isWindows } = params;

  if (!Number.isFinite(detected.latitude) || !Number.isFinite(detected.longitude)) {
    return {
      action: "error",
      notice: {
        tone: "warning",
        text: "Gagal mendeteksi lokasi otomatis. Geser pin di peta (mode Satelit) atau tempel koordinat / link Google Maps di kolom pencarian.",
      },
    };
  }

  const coords = {
    latitude: Number(detected.latitude.toFixed(6)),
    longitude: Number(detected.longitude.toFixed(6)),
  };
  const isNativeOs = detected.source === "corelocation" || detected.source === "winrt";
  const accNum =
    typeof detected.accuracyMeters === "number" && Number.isFinite(detected.accuracyMeters)
      ? Math.round(detected.accuracyMeters)
      : null;

  if (isNativeOs) {
    const providerName =
      detected.source === "winrt" ? "Windows Location Service" : "macOS CoreLocation";
    const posSrc = (detected.positionSource || "").toLowerCase();

    if (
      posSrc === "ip" ||
      posSrc === "default" ||
      posSrc === "obfuscated" ||
      (accNum !== null && accNum >= 5000)
    ) {
      return {
        action: "keep_pin",
        notice: {
          tone: "warning",
          text: `${providerName} hanya membaca perkiraan kasar/IP (±${accNum ?? 50000}m). Pin tidak diubah. Pilih atap kantor di mode Satelit atau tempel link Google Maps (maps.app.goo.gl) di kolom pencarian.`,
        },
      };
    }

    // Windows desktop PCs lack GNSS satellites; Microsoft's Wi-Fi database in Indonesia often
    // drifts hundreds of meters even when reporting ~50-150m accuracy. Only auto-apply Windows
    // fixes from hardware satellite GNSS or ultra-tight <= 35m fixes; pan-only otherwise.
    const isUnverifiedWindowsWifi =
      detected.source === "winrt" &&
      posSrc === "wifi" &&
      (accNum === null || accNum > 35);

    if (isUnverifiedWindowsWifi) {
      return {
        action: "pan_only",
        coords,
        zoom: 17,
        notice: {
          tone: "warning",
          text: `Windows Location (Wi-Fi ±${accNum ?? "?"}m) sering meleset di PC tanpa GPS satelit. Pin belum diubah — klik tepat di atap kantor (mode Satelit) atau tempel link Google Maps (maps.app.goo.gl) dari HP.`,
        },
      };
    }

    if (accNum === null || accNum <= MAX_ACCEPTABLE_DESKTOP_ACCURACY_METERS) {
      const accLabel = accNum ? ` (±${accNum}m)` : "";
      return {
        action: "apply",
        coords,
        zoom: 19,
        notice: {
          tone: "accurate",
          text: `Lokasi presisi dari ${providerName}${accLabel}. Periksa pin di peta (atau mode Satelit) untuk memastikan tepat di pintu/atap kantor.`,
        },
      };
    }

    return {
      action: "pan_only",
      coords,
      zoom: 16,
      notice: {
        tone: "warning",
        text: `Sinyal ${providerName} kurang presisi (±${accNum}m). Pin tidak diubah. Pilih atap kantor di mode Satelit atau tempel link Google Maps di atas.`,
      },
    };
  }

  const browserCoords = await tryBrowserGeolocation().catch(() => null);
  if (
    browserCoords &&
    Number.isFinite(browserCoords.latitude) &&
    Number.isFinite(browserCoords.longitude) &&
    (browserCoords.accuracy === undefined ||
      browserCoords.accuracy <= MAX_ACCEPTABLE_DESKTOP_ACCURACY_METERS)
  ) {
    const acc = browserCoords.accuracy ? ` (±${Math.round(browserCoords.accuracy)}m)` : "";
    return {
      action: "apply",
      coords: {
        latitude: Number(browserCoords.latitude.toFixed(6)),
        longitude: Number(browserCoords.longitude.toFixed(6)),
      },
      zoom: 19,
      notice: {
        tone: "accurate",
        text: `Lokasi presisi perangkat terdeteksi${acc}.`,
      },
    };
  }

  const settingsHint = isWindows
    ? "Aktifkan Windows Settings → Privacy & security → Location → 'Let desktop apps access your location' (dan nyalakan Wi-Fi agar triangulasi presisi)"
    : "Aktifkan System Settings → Privacy & Security → Location Services untuk Zulkan Admin (dan pastikan Wi-Fi menyala)";

  return {
    action: "pan_only",
    coords,
    zoom: 13,
    notice: {
      tone: "warning",
      text: `${
        detected.denied ? "Izin Lokasi OS ditolak." : "Lokasi presisi OS tidak tersedia."
      } Pin tersimpan TIDAK diubah agar tidak meleset ke IP ISP (±15km). ${settingsHint}, atau klik mode Satelit / tempel koordinat Google Maps.`,
    },
  };
}
