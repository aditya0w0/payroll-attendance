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

export function parseDirectCoordinates(
  input: string
): { latitude: number; longitude: number } | null {
  const trimmed = input.trim();
  const match =
    trimmed.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ||
    trimmed.match(/[?&](?:q|ll)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ||
    trimmed.match(/^(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lng = parseFloat(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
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

    if (detected.positionSource === "ip" || (accNum !== null && accNum >= 5000)) {
      return {
        action: "keep_pin",
        notice: {
          tone: "warning",
          text: `Izin Lokasi ${providerName} aktif, namun PC ini tidak memiliki Wi-Fi/GPS sehingga OS hanya membaca lokasi IP (±${accNum ?? 50000}m). Pin & peta tetap dipertahankan — klik atap kantor di mode Satelit atau tempel koordinat Google Maps.`,
        },
      };
    }

    return {
      action: "pan_only",
      coords,
      zoom: 16,
      notice: {
        tone: "warning",
        text: `${providerName} hanya mendapat sinyal kasar (±${accNum}m, biasanya karena PC memakai kabel LAN tanpa Wi-Fi). Pin tersimpan tidak diubah — aktifkan mode Satelit lalu klik atap kantor, atau tempel koordinat Google Maps.`,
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
    : "Aktifkan System Settings → Privacy & Security → Location Services untuk AiraPay Admin (dan pastikan Wi-Fi menyala)";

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
