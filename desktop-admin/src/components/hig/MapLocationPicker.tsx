import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { AlertTriangle, CheckCircle2, Loader2, LocateFixed, MapPin, Search, ZoomIn, ZoomOut } from "lucide-react";
import { officeConfigService, type PlaceSearchResult } from "@/services/officeConfigService";
import { Button } from "@/components/hig/Button";

function parseDirectCoordinates(input: string): { latitude: number; longitude: number } | null {
  const trimmed = input.trim();
  // Match Google Maps @lat,lng or ?q=lat,lng or plain "lat, lng"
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

interface MapLocationPickerProps {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  officeName?: string;
  searchPlaceholder?: string;
  searchButtonLabel?: string;
  radiusBadgePrefix?: string;
  radiusBadgeValue?: string;
  onChange: (coords: { latitude: number; longitude: number }) => void;
}

const CARTO_API_KEY =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_CARTO_BASEMAP_KEY ||
  "cb1_5i9n_1_b12d18ad80b918f4d0ebbef4";
const LIGHT_TILES = `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`;
const DARK_TILES = `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildApplePinIcon(label?: string): L.DivIcon {
  const pillHtml = label
    ? `<div style="position:absolute;bottom:22px;left:50%;transform:translateX(-50%);white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis;background:#0071E3;color:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',sans-serif;font-size:12px;font-weight:600;padding:5px 13px;border-radius:999px;box-shadow:0 4px 12px rgba(0,113,227,0.32);letter-spacing:-0.01em;">${escapeHtml(
        label
      )}</div>`
    : "";

  return L.divIcon({
    className: "airapay-apple-pin",
    html: `<div style="position:relative;width:16px;height:16px;">
      ${pillHtml}
      <div style="width:16px;height:16px;border-radius:999px;background:#0071E3;border:3px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,113,227,0.45);"></div>
    </div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

export function MapLocationPicker({
  latitude,
  longitude,
  radiusMeters,
  officeName,
  searchPlaceholder = "Search office address or landmark...",
  searchButtonLabel,
  radiusBadgePrefix,
  radiusBadgeValue,
  onChange,
}: MapLocationPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<{
    tone: "accurate" | "warning";
    text: string;
  } | null>(null);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);

  const handleGetCurrentLocation = async () => {
    setLocating(true);
    setLocationNotice(null);
    try {
      // 1. Primary: Native OS location (macOS CoreLocation / Apple Wi-Fi Positioning ~15-35m accuracy)
      try {
        const detected = await officeConfigService.detectLocation();
        if (Number.isFinite(detected.latitude) && Number.isFinite(detected.longitude)) {
          const coords = {
            latitude: Number(detected.latitude.toFixed(6)),
            longitude: Number(detected.longitude.toFixed(6)),
          };
          onChange(coords);
          if (detected.source === "corelocation") {
            mapRef.current?.setView([coords.latitude, coords.longitude], 18, { animate: true });
            const acc = detected.accuracyMeters ? ` (±${Math.round(detected.accuracyMeters)}m)` : "";
            setLocationNotice({
              tone: "accurate",
              text: `Lokasi akurat dari macOS CoreLocation${acc}.`,
            });
            return;
          }

          // Native CoreLocation unavailable or denied -> try browser geolocation before keeping IP estimate
          const browserCoords = await new Promise<{ latitude: number; longitude: number; accuracy?: number } | null>(
            (resolve) => {
              if (typeof navigator === "undefined" || !navigator.geolocation) {
                resolve(null);
                return;
              }
              navigator.geolocation.getCurrentPosition(
                (pos) =>
                  resolve({
                    latitude: Number(pos.coords.latitude.toFixed(6)),
                    longitude: Number(pos.coords.longitude.toFixed(6)),
                    accuracy: pos.coords.accuracy,
                  }),
                () => resolve(null),
                { enableHighAccuracy: true, timeout: 4000, maximumAge: 0 }
              );
            }
          );

          if (browserCoords) {
            onChange({ latitude: browserCoords.latitude, longitude: browserCoords.longitude });
            mapRef.current?.setView([browserCoords.latitude, browserCoords.longitude], 18, { animate: true });
            const acc = browserCoords.accuracy ? ` (±${Math.round(browserCoords.accuracy)}m)` : "";
            setLocationNotice({
              tone: "accurate",
              text: `Lokasi perangkat terdeteksi${acc}.`,
            });
            return;
          }

          setLocationNotice({
            tone: "warning",
            text: "Menggunakan perkiraan IP ISP (±5–30km) karena macOS Location Services / Wi-Fi tidak aktif. Aktifkan Lokasi di System Settings macOS, geser pin peta, atau tempel link/koordinat Google Maps di kolom pencarian.",
          });
          return;
        }
      } catch {
        setLocationNotice({
          tone: "warning",
          text: "Gagal mendeteksi lokasi otomatis. Geser pin di peta atau tempel koordinat / link Google Maps di kolom pencarian.",
        });
      }
    } finally {
      setLocating(false);
    }
  };

  const handleImmediateSearchLock = async () => {
    const q = query.trim();
    if (q.length < 2) return;

    const directCoords = parseDirectCoordinates(q);
    if (directCoords) {
      onChange(directCoords);
      mapRef.current?.setView([directCoords.latitude, directCoords.longitude], 18, { animate: true });
      setResults([]);
      setLocationNotice({
        tone: "accurate",
        text: `Koordinat dikunci tepat: ${directCoords.latitude}, ${directCoords.longitude}`,
      });
      return;
    }

    setSearching(true);
    try {
      const hits = results.length > 0 ? results : await officeConfigService.searchPlaces(q);
      if (hits.length > 0) {
        const best = hits[0];
        onChange({
          latitude: Number(best.latitude.toFixed(6)),
          longitude: Number(best.longitude.toFixed(6)),
        });
        mapRef.current?.setView([best.latitude, best.longitude], 17, { animate: true });
        setQuery(best.name || best.displayName);
        setResults([]);
        setLocationNotice(null);
      }
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const lat = Number.isFinite(latitude) ? latitude : -6.9338;
    const lng = Number.isFinite(longitude) ? longitude : 109.6541;
    const isDark = document.documentElement.classList.contains("dark");

    const map = L.map(containerRef.current, {
      center: [lat, lng],
      zoom: 16,
      zoomControl: false,
    });
    mapRef.current = map;

    const tileLayer = L.tileLayer(isDark ? DARK_TILES : LIGHT_TILES, {
      maxZoom: 20,
      subdomains: "abcd",
      attribution: "&copy; OpenStreetMap &copy; CARTO",
    }).addTo(map);
    tileLayerRef.current = tileLayer;

    const marker = L.marker([lat, lng], {
      icon: buildApplePinIcon(officeName),
      draggable: true,
    }).addTo(map);
    markerRef.current = marker;

    const circle = L.circle([lat, lng], {
      radius: Math.max(5, radiusMeters || 50),
      color: "#0071E3",
      weight: 2,
      fillColor: "#0071E3",
      fillOpacity: 0.16,
    }).addTo(map);
    circleRef.current = circle;

    marker.on("dragend", () => {
      const pos = marker.getLatLng();
      const nextLat = Number(pos.lat.toFixed(6));
      const nextLng = Number(pos.lng.toFixed(6));
      circle.setLatLng([nextLat, nextLng]);
      onChange({ latitude: nextLat, longitude: nextLng });
    });

    map.on("click", (ev: L.LeafletMouseEvent) => {
      const nextLat = Number(ev.latlng.lat.toFixed(6));
      const nextLng = Number(ev.latlng.lng.toFixed(6));
      marker.setLatLng([nextLat, nextLng]);
      circle.setLatLng([nextLat, nextLng]);
      onChange({ latitude: nextLat, longitude: nextLng });
    });

    // React to system/manual dark mode switches live
    const themeObserver = new MutationObserver(() => {
      const darkNow = document.documentElement.classList.contains("dark");
      tileLayerRef.current?.setUrl(darkNow ? DARK_TILES : LIGHT_TILES);
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      themeObserver.disconnect();
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
    // Initialize map once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapRef.current || !markerRef.current || !circleRef.current) return;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    markerRef.current.setLatLng([latitude, longitude]);
    circleRef.current.setLatLng([latitude, longitude]);
    circleRef.current.setRadius(Math.max(5, radiusMeters || 50));
    mapRef.current.panTo([latitude, longitude], { animate: false });
  }, [latitude, longitude, radiusMeters]);

  useEffect(() => {
    if (!markerRef.current) return;
    markerRef.current.setIcon(buildApplePinIcon(officeName));
  }, [officeName]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const hits = await officeConfigService.searchPlaces(q);
        setResults(hits);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-3">
      <div className="relative flex items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[var(--hig-text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            className="hig-input pl-9 pr-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleImmediateSearchLock();
              }
            }}
            placeholder={searchPlaceholder}
          />
          {searching && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--hig-text-secondary)] absolute right-3 top-1/2 -translate-y-1/2" />
          )}

          {results.length > 0 && (
            <div className="absolute z-[500] mt-1 w-full rounded-xl bg-[var(--hig-surface)] border border-[var(--hig-border)] shadow-lg max-h-48 overflow-y-auto divide-y divide-[var(--hig-separator)]">
              {results.map((item, idx) => (
                <button
                  key={`${item.latitude}-${item.longitude}-${idx}`}
                  type="button"
                  onClick={() => {
                    onChange({
                      latitude: Number(item.latitude.toFixed(6)),
                      longitude: Number(item.longitude.toFixed(6)),
                    });
                    setResults([]);
                    setQuery(item.name || item.displayName);
                  }}
                  className="w-full px-3 py-2 text-left text-[12px] hover:bg-[var(--hig-surface-alt)] flex items-start gap-2"
                >
                  <MapPin className="w-3.5 h-3.5 text-[var(--hig-accent)] shrink-0 mt-0.5" />
                  <span className="truncate">{item.displayName}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {searchButtonLabel && (
          <Button
            type="button"
            variant="secondary"
            className="h-[38px] whitespace-nowrap shrink-0"
            onClick={() => void handleImmediateSearchLock()}
            loading={searching}
          >
            {searchButtonLabel}
          </Button>
        )}
      </div>

      {locationNotice && (
        <div
          className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] border ${
            locationNotice.tone === "accurate"
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
              : "bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-300"
          }`}
        >
          {locationNotice.tone === "accurate" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="leading-snug">{locationNotice.text}</span>
        </div>
      )}

      <div className="airapay-apple-map relative isolate z-0 h-[320px] lg:h-[380px] xl:h-[420px] w-full rounded-2xl overflow-hidden border border-[var(--hig-border)] bg-[#eef2f5] dark:bg-[#1c1c1e]">
        <div ref={containerRef} className="h-full w-full" />

        <div className="pointer-events-none absolute bottom-3 right-3 z-[400] px-3.5 py-1.5 rounded-xl bg-[var(--hig-surface)]/95 border border-[var(--hig-border)] shadow-sm text-[12px] font-medium text-[var(--hig-text)] tabular-nums">
          <span>{radiusBadgePrefix ?? "Radius:"} </span>
          <span className="font-semibold text-[var(--hig-accent)]">
            {radiusBadgeValue ?? `${radiusMeters}m`}
          </span>
        </div>

        <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => void handleGetCurrentLocation()}
            disabled={locating}
            className="w-8 h-8 rounded-lg bg-[var(--hig-surface)]/95 border border-[var(--hig-border)] shadow-sm flex items-center justify-center hover:bg-[var(--hig-surface-alt)] text-[var(--hig-accent)] disabled:opacity-60"
            title="Use Current Location"
          >
            {locating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LocateFixed className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="w-8 h-8 rounded-lg bg-[var(--hig-surface)]/95 border border-[var(--hig-border)] shadow-sm flex items-center justify-center hover:bg-[var(--hig-surface-alt)]"
            title="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="w-8 h-8 rounded-lg bg-[var(--hig-surface)]/95 border border-[var(--hig-border)] shadow-sm flex items-center justify-center hover:bg-[var(--hig-surface-alt)]"
            title="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
