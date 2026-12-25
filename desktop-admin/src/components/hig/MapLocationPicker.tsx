import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { AlertTriangle, CheckCircle2, Layers, Loader2, LocateFixed, MapPin, Search, ZoomIn, ZoomOut } from "lucide-react";
import { officeConfigService, type PlaceSearchResult } from "@/services/officeConfigService";
import {
  isGoogleMapsUrl,
  parseDirectCoordinates,
  parsePlusCodeQuery,
  resolveDesktopLocationFix,
  resolveSearchLocation,
  type BrowserCoords,
} from "@/lib/locationResolver";
import { Button } from "@/components/hig/Button";
import { usePreferences } from "@/state/PreferencesContext";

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
const SATELLITE_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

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
  const { locale } = usePreferences();
  const isId = locale === "id";
  const prefersReducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");
  const mapStyleRef = useRef<"street" | "satellite">("street");
  mapStyleRef.current = mapStyle;
  const [locationNotice, setLocationNotice] = useState<{
    tone: "accurate" | "warning";
    text: string;
  } | null>(null);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);

  const handleGetCurrentLocation = async () => {
    setLocating(true);
    setLocationNotice(null);
    const isWindows =
      typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");

    const tryBrowserGeolocation = () =>
      new Promise<BrowserCoords | null>((resolve) => {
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
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
        );
      });

    try {
      const detected = await officeConfigService.detectLocation();
      const outcome = await resolveDesktopLocationFix({
        detected,
        tryBrowserGeolocation,
        isWindows,
      });

      if (outcome.action === "apply" && outcome.coords) {
        onChange(outcome.coords);
      }
      if (outcome.coords && outcome.zoom) {
        mapRef.current?.setView([outcome.coords.latitude, outcome.coords.longitude], outcome.zoom, {
          animate: !prefersReducedMotion(),
        });
      }
      setLocationNotice(outcome.notice);
    } catch {
      setLocationNotice({
        tone: "warning",
        text: isId
          ? "Gagal mendeteksi lokasi otomatis. Geser pin di peta (mode Satelit) atau tempel koordinat / link Google Maps di kolom pencarian."
          : "Automatic location detection failed. Drag the map pin (Satellite mode) or paste coordinates / a Google Maps link into search.",
      });
    } finally {
      setLocating(false);
    }
  };

  const lastLockedQueryRef = useRef<string | null>(null);

  const handleImmediateSearchLock = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (q.length < 2) return;

    setSearching(true);
    try {
      const resolved = await resolveSearchLocation({
        query: q,
        currentPin: {
          latitude: Number.isFinite(latitude) ? latitude : -6.9338,
          longitude: Number.isFinite(longitude) ? longitude : 109.6541,
        },
        cachedResults: overrideQuery ? [] : results,
        searchPlaces: (text) => officeConfigService.searchPlaces(text),
      });

      if (resolved) {
        onChange(resolved.coords);
        mapRef.current?.setView(
          [resolved.coords.latitude, resolved.coords.longitude],
          resolved.zoom,
          { animate: !prefersReducedMotion() }
        );
        if (resolved.label) {
          lastLockedQueryRef.current = resolved.label.trim();
          setQuery(resolved.label);
        }
        setResults([]);
        setLocationNotice({
          tone: "accurate",
          text: resolved.noticeText,
        });
      } else {
        setResults([]);
        setLocationNotice({
          tone: "warning",
          text: isId
            ? `Lokasi tidak ditemukan untuk "${q}". Coba tempel koordinat (-6.9275, 109.6581), Plus Code, atau link Google Maps.`
            : `No location found for "${q}". Paste coordinates (-6.9275, 109.6581), a Plus Code, or a Google Maps link.`,
        });
      }
    } catch {
      setResults([]);
      setLocationNotice({
        tone: "warning",
        text: isId
          ? "Gagal mencari lokasi. Periksa koneksi internet atau tempel koordinat Google Maps langsung."
          : "Location search failed. Check your connection or paste Google Maps coordinates directly.",
      });
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (results.length === 0) return;
    const onPointerDown = (e: MouseEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(e.target as Node)) {
        setResults([]);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [results.length]);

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
      maxNativeZoom: 19,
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
      onChangeRef.current({ latitude: nextLat, longitude: nextLng });
    });

    map.on("click", (ev: L.LeafletMouseEvent) => {
      const nextLat = Number(ev.latlng.lat.toFixed(6));
      const nextLng = Number(ev.latlng.lng.toFixed(6));
      marker.setLatLng([nextLat, nextLng]);
      circle.setLatLng([nextLat, nextLng]);
      onChangeRef.current({ latitude: nextLat, longitude: nextLng });
    });

    // React to system/manual dark mode switches live (when in street basemap mode)
    const themeObserver = new MutationObserver(() => {
      if (mapStyleRef.current !== "street") return;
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
    if (!tileLayerRef.current) return;
    if (mapStyle === "satellite") {
      tileLayerRef.current.setUrl(SATELLITE_TILES);
    } else {
      const darkNow = document.documentElement.classList.contains("dark");
      tileLayerRef.current.setUrl(darkNow ? DARK_TILES : LIGHT_TILES);
    }
  }, [mapStyle]);

  useEffect(() => {
    if (!markerRef.current) return;
    markerRef.current.setIcon(buildApplePinIcon(officeName));
  }, [officeName]);

  useEffect(() => {
    const q = query.trim();
    if (
      q.length < 3 ||
      (lastLockedQueryRef.current !== null && q === lastLockedQueryRef.current) ||
      parseDirectCoordinates(q) ||
      parsePlusCodeQuery(q) ||
      isGoogleMapsUrl(q) ||
      /https?:\/\//i.test(q)
    ) {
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
        <div ref={searchWrapperRef} className="relative flex-1">
          <Search
            className="w-3.5 h-3.5 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            className="hig-input pl-9 pr-9"
            aria-label={searchPlaceholder}
            value={query}
            onChange={(e) => {
              lastLockedQueryRef.current = null;
              setQuery(e.target.value);
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData("text")?.trim();
              if (
                pasted &&
                (parseDirectCoordinates(pasted) ||
                  isGoogleMapsUrl(pasted) ||
                  parsePlusCodeQuery(pasted))
              ) {
                e.preventDefault();
                lastLockedQueryRef.current = pasted;
                setQuery(pasted);
                setResults([]);
                void handleImmediateSearchLock(pasted);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleImmediateSearchLock();
              } else if (e.key === "Escape") {
                setResults([]);
              }
            }}
            placeholder={searchPlaceholder}
          />
          {searching && (
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-muted absolute right-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
          )}

          {results.length > 0 && (
            <div className="absolute z-[500] mt-1 w-full rounded-xl bg-surface border border-line shadow-lg max-h-48 overflow-y-auto divide-y divide-separator">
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
                    const chosenLabel = item.name || item.displayName;
                    lastLockedQueryRef.current = chosenLabel.trim();
                    setQuery(chosenLabel);
                  }}
                  className="w-full px-3 py-2 text-left text-[12px] hover:bg-surface-alt flex items-start gap-2"
                >
                  <MapPin className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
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
          role={locationNotice.tone === "warning" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] border ${
            locationNotice.tone === "accurate"
              ? "bg-success-tint border-[var(--hig-green)]/25 text-success"
              : "bg-warning-tint border-[var(--hig-orange)]/25 text-warning"
          }`}
        >
          {locationNotice.tone === "accurate" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="leading-snug">{locationNotice.text}</span>
        </div>
      )}

      <div className="airapay-apple-map relative isolate z-0 h-[320px] lg:h-[380px] xl:h-[420px] w-full rounded-2xl overflow-hidden border border-line bg-[#eef2f5] dark:bg-[#1c1c1e]">
        <div ref={containerRef} className="h-full w-full" />

        <div className="absolute top-3 left-3 z-[400] inline-flex items-center rounded-lg bg-surface/95 border border-line shadow-sm p-0.5 text-[11.5px] font-medium">
          <button
            type="button"
            onClick={() => setMapStyle("street")}
            aria-pressed={mapStyle === "street"}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              mapStyle === "street"
                ? "bg-accent-solid text-white shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            {isId ? "Peta" : "Map"}
          </button>
          <button
            type="button"
            onClick={() => setMapStyle("satellite")}
            aria-pressed={mapStyle === "satellite"}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
              mapStyle === "satellite"
                ? "bg-accent-solid text-white shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            <Layers className="w-3 h-3" aria-hidden="true" />
            <span>{isId ? "Satelit" : "Satellite"}</span>
          </button>
        </div>

        <div className="pointer-events-none absolute bottom-3 right-3 z-[400] px-3.5 py-1.5 rounded-xl bg-surface/95 border border-line shadow-sm text-[12px] font-medium text-ink tabular-nums">
          <span>{radiusBadgePrefix ?? "Radius:"} </span>
          <span className="font-semibold text-accent">
            {radiusBadgeValue ?? `${radiusMeters}m`}
          </span>
        </div>

        <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => void handleGetCurrentLocation()}
            disabled={locating}
            className="hig-icon-btn text-accent"
            aria-label={isId ? "Gunakan Lokasi Saat Ini" : "Use Current Location"}
            title={isId ? "Gunakan Lokasi Saat Ini" : "Use Current Location"}
          >
            {locating ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <LocateFixed className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="hig-icon-btn"
            aria-label={isId ? "Perbesar peta" : "Zoom in"}
            title={isId ? "Perbesar peta" : "Zoom in"}
          >
            <ZoomIn className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="hig-icon-btn"
            aria-label={isId ? "Perkecil peta" : "Zoom out"}
            title={isId ? "Perkecil peta" : "Zoom out"}
          >
            <ZoomOut className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
