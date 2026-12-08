import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2, Network, RefreshCw, SlidersHorizontal, Wifi } from "lucide-react";
import { officeConfigService, organizationService } from "@/services";
import type { LocalNetworkInfo } from "@/domain/models";
import { formatTenantDisplay } from "@/services/organizationService";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Badge } from "@/components/hig/Badge";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { MapLocationPicker } from "@/components/hig/MapLocationPicker";

interface OfficeFormDraft {
  tenantName: string;
  locationLabel: string;
  latitude: string;
  longitude: string;
  radiusMeters: string;
  maxGpsAccuracy: string;
  officePublicIp: string;
  officeWifiBssids: string;
  allowBssidFallback: boolean;
  autoSyncIp: boolean;
  enforceGeofence: boolean;
  enforceWifiIp: boolean;
}

export function OfficeSettingsView({
  refreshSignal,
  onTenantDisplayChange,
}: {
  refreshSignal: number;
  onTenantDisplayChange?: (displayName: string) => void;
}) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [detectingIp, setDetectingIp] = useState(false);
  const [detectingNet, setDetectingNet] = useState(false);
  const [localNet, setLocalNet] = useState<LocalNetworkInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvancedCoords, setShowAdvancedCoords] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [draft, setDraft] = useState<OfficeFormDraft>({
    tenantName: "",
    locationLabel: "",
    latitude: "-6.9338",
    longitude: "109.6541",
    radiusMeters: "50",
    maxGpsAccuracy: "80",
    officePublicIp: "",
    officeWifiBssids: "",
    allowBssidFallback: true,
    autoSyncIp: true,
    enforceGeofence: true,
    enforceWifiIp: false,
  });

  const hydratedRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<OfficeFormDraft>(draft);
  latestDraftRef.current = draft;

  const persistDraft = useCallback(
    async (next: OfficeFormDraft) => {
      const lat = parseFloat(next.latitude);
      const lng = parseFloat(next.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        setSaveState("idle");
        return;
      }

      const cleanTenant = next.tenantName.trim() || (isId ? "Kantor Utama" : "Main Office");
      const cleanLoc = next.locationLabel.trim() || null;
      const displayName = formatTenantDisplay(cleanTenant, cleanLoc);

      setSaveState("saving");
      try {
        await Promise.all([
          organizationService.update({ name: cleanTenant, locationLabel: cleanLoc }),
          officeConfigService.save({
            officeName: displayName,
            latitude: lat,
            longitude: lng,
            radiusMeters: parseInt(next.radiusMeters, 10) || 50,
            maxGpsAccuracy: parseInt(next.maxGpsAccuracy, 10) || 80,
            officePublicIp: next.officePublicIp.trim() || null,
            officeWifiBssids: next.officeWifiBssids.trim() || null,
            allowBssidFallback: next.allowBssidFallback,
            autoSyncIp: next.autoSyncIp,
            enforceGeofence: next.enforceGeofence,
            enforceWifiIp: next.enforceWifiIp,
          }),
        ]);
        onTenantDisplayChange?.(displayName);
        setSaveState("saved");
      } catch (err) {
        setSaveState("idle");
        showToast(DomainError.fromUnknown(err).message, "error");
      }
    },
    [isId, onTenantDisplayChange, showToast]
  );

  const updateAndAutoSave = useCallback(
    (patch: Partial<OfficeFormDraft>, immediate = false) => {
      const next: OfficeFormDraft = { ...latestDraftRef.current, ...patch };
      latestDraftRef.current = next;
      setDraft(next);

      if (!hydratedRef.current) return;

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (immediate) {
        void persistDraft(next);
      } else {
        setSaveState("saving");
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void persistDraft(latestDraftRef.current);
        }, 500);
      }
    },
    [persistDraft]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orgInfo, cfg, detectedNet] = await Promise.all([
        organizationService.get().catch(() => null),
        officeConfigService.get(),
        officeConfigService.detectLocalNetwork().catch(() => null),
      ]);
      if (detectedNet) setLocalNet(detectedNet);
      const loaded: OfficeFormDraft = {
        tenantName: orgInfo?.name || cfg.officeName,
        locationLabel: orgInfo?.locationLabel || "",
        latitude: String(cfg.latitude),
        longitude: String(cfg.longitude),
        radiusMeters: String(cfg.radiusMeters),
        maxGpsAccuracy: String(cfg.maxGpsAccuracy),
        officePublicIp: cfg.officePublicIp ?? "",
        officeWifiBssids: cfg.officeWifiBssids ?? "",
        allowBssidFallback: cfg.allowBssidFallback ?? true,
        autoSyncIp: cfg.autoSyncIp ?? true,
        enforceGeofence: cfg.enforceGeofence,
        enforceWifiIp: cfg.enforceWifiIp,
      };
      latestDraftRef.current = loaded;
      setDraft(loaded);
      hydratedRef.current = true;

      if (cfg.updatedAt) {
        const dt = new Date(cfg.updatedAt);
        if (!Number.isNaN(dt.getTime())) {
          setLastSyncedAt(
            dt.toLocaleTimeString(locale === "id" ? "id-ID" : "en-US", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })
          );
        }
      }
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const handleDetectIp = async () => {
    setDetectingIp(true);
    try {
      const ip = await officeConfigService.detectMyIp();
      if (ip) {
        const nowStr = new Date().toLocaleTimeString(locale === "id" ? "id-ID" : "en-US", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        setLastSyncedAt(nowStr);
        updateAndAutoSave({ officePublicIp: ip }, true);
        showToast(
          isId ? `IP publik diperbarui: ${ip}` : `Public IP updated: ${ip}`,
          "success"
        );
      }
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setDetectingIp(false);
    }
  };

  const handleToggleAutoSync = (checked: boolean) => {
    updateAndAutoSave({ autoSyncIp: checked }, true);
    if (checked && !draft.officePublicIp.trim()) {
      void handleDetectIp();
    }
  };

  const handleDetectLocalNetwork = async () => {
    setDetectingNet(true);
    try {
      const info = await officeConfigService.detectLocalNetwork();
      setLocalNet(info);
      if (info.wifiBssid) {
        const existing = draft.officeWifiBssids
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const normalized = info.wifiBssid.trim().toLowerCase();
        const nextList = existing.includes(normalized)
          ? existing.join(", ")
          : [...existing, normalized].join(", ");
        updateAndAutoSave({ officeWifiBssids: nextList }, true);
        showToast(
          isId
            ? `BSSID Wi-Fi ditambahkan: ${normalized}`
            : `Wi-Fi BSSID added: ${normalized}`,
          "success"
        );
      } else if (info.connectionType === "ethernet") {
        showToast(
          isId
            ? `Ethernet LAN terdeteksi (${info.localLanIp || "LAN"}). IP Publik otomatis selaras dengan router; masukkan BSSID Wi-Fi router secara manual jika perlu fallback.`
            : `Ethernet LAN detected (${info.localLanIp || "LAN"}). Public WAN IP works automatically; enter router Wi-Fi BSSID(s) manually for dynamic-IP fallback.`,
          "info"
        );
      } else {
        showToast(
          isId
            ? "BSSID Wi-Fi tidak tersedia dari OS (macOS membatasi BSSID tanpa izin Lokasi). Anda dapat menyalin BSSID dari aplikasi Flutter atau halaman router."
            : "Wi-Fi BSSID unavailable from OS (macOS redacts BSSID without Location Services). Copy it from the Flutter app or router admin page.",
          "info"
        );
      }
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setDetectingNet(false);
    }
  };

  if (loading && !draft.tenantName) return <EmptyState title={t.app.loading} />;

  const parsedRadius = parseInt(draft.radiusMeters, 10) || 50;
  const sliderRadius = Math.min(200, Math.max(25, parsedRadius));
  const storeLabel = formatTenantDisplay(
    draft.tenantName || (isId ? "Kantor Utama" : "Main Office"),
    draft.locationLabel
  );

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {/* Interactive Apple-style Map + Geofence Slider Card */}
      <Card className="space-y-5">
        <MapLocationPicker
          latitude={Number.isFinite(parseFloat(draft.latitude)) ? parseFloat(draft.latitude) : -6.9338}
          longitude={Number.isFinite(parseFloat(draft.longitude)) ? parseFloat(draft.longitude) : 109.6541}
          radiusMeters={parsedRadius}
          officeName={storeLabel}
          searchPlaceholder={
            isId
              ? "Cari alamat toko atau nama gedung..."
              : "Search store address or landmark..."
          }
          searchButtonLabel={isId ? "Cari & Kunci" : "Search & Lock"}
          radiusBadgePrefix={isId ? "Radius Aktif:" : "Active Radius:"}
          radiusBadgeValue={`${parsedRadius} ${isId ? "meter" : "meters"}`}
          onChange={({ latitude: nextLat, longitude: nextLng }) => {
            updateAndAutoSave(
              { latitude: String(nextLat), longitude: String(nextLng) },
              true
            );
          }}
        />

        {/* Interactive Geofence Radius Slider */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[13.5px] font-semibold text-[var(--hig-text)]">
              {isId ? "Radius Geofence GPS" : "GPS Geofence Radius"}
            </label>
            <span className="text-[14px] font-semibold text-[var(--hig-accent)] tabular-nums">
              {parsedRadius} m
            </span>
          </div>
          <input
            type="range"
            min={25}
            max={200}
            step={5}
            value={sliderRadius}
            onChange={(e) => updateAndAutoSave({ radiusMeters: e.target.value }, false)}
            className="hig-slider"
          />
          <div className="flex items-center justify-between text-[11.5px] text-[var(--hig-text-tertiary)] tabular-nums">
            <span>{isId ? "25m (Ketat)" : "25m (Strict)"}</span>
            <span>{isId ? "50m (Rekomendasi Toko)" : "50m (Recommended)"}</span>
            <span>120m</span>
            <span>{isId ? "200m (Area Luas)" : "200m (Wide Area)"}</span>
          </div>
        </div>

        {/* Tenant Name, Location & Optional Fine-Tuning Coordinates */}
        <div className="pt-3.5 border-t border-[var(--hig-separator)] space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-[260px]">
              <div>
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {isId ? "Nama Bisnis / Tenant" : "Business / Tenant Name"}
                </label>
                <input
                  className="hig-input"
                  value={draft.tenantName}
                  onChange={(e) => updateAndAutoSave({ tenantName: e.target.value }, false)}
                  placeholder="Kopi Senja"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {isId ? "Lokasi / Cabang" : "Branch / Location"}
                </label>
                <input
                  className="hig-input"
                  value={draft.locationLabel}
                  onChange={(e) => updateAndAutoSave({ locationLabel: e.target.value }, false)}
                  placeholder={isId ? "Kemang" : "Downtown"}
                />
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {saveState === "saving" && (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--hig-text-secondary)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{isId ? "Menyimpan..." : "Saving..."}</span>
                </span>
              )}
              {saveState === "saved" && (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--hig-green)] font-medium">
                  <Check className="w-3.5 h-3.5" />
                  <span>{isId ? "Tersimpan" : "Saved"}</span>
                </span>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setShowAdvancedCoords((v) => !v)}
                className="h-[38px] whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {showAdvancedCoords
                    ? isId
                      ? "Sembunyikan Koordinat"
                      : "Hide Coordinates"
                    : isId
                    ? "Koordinat & IP Manual"
                    : "Coordinates & Manual IP"}
                </span>
              </Button>
            </div>
          </div>

          {showAdvancedCoords && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="block text-[11.5px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {t.office.latitude}
                </label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  step="any"
                  value={draft.latitude}
                  onChange={(e) => updateAndAutoSave({ latitude: e.target.value }, false)}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {t.office.longitude}
                </label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  step="any"
                  value={draft.longitude}
                  onChange={(e) => updateAndAutoSave({ longitude: e.target.value }, false)}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {t.office.maxGpsAccuracy}
                </label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  value={draft.maxGpsAccuracy}
                  onChange={(e) => updateAndAutoSave({ maxGpsAccuracy: e.target.value }, false)}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[var(--hig-text-secondary)] mb-1">
                  {t.office.publicIp}
                </label>
                <input
                  className="hig-input tabular-nums"
                  value={draft.officePublicIp}
                  onChange={(e) => updateAndAutoSave({ officePublicIp: e.target.value }, false)}
                  placeholder="203.0.113.10"
                />
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Grouped Native macOS Settings Card (All Toggles Auto-Save Immediately) */}
      <Card padding="none" className="divide-y divide-[var(--hig-separator)]">
        {/* Row 1: Enforce GPS Geofence */}
        <div className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-[var(--hig-text)]">
              {isId ? "Wajib di Dalam Radius GPS" : t.office.enforceGeofence}
            </div>
            <p className="text-[12.5px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
              {isId
                ? `Tolak absensi jika posisi HP di luar radius ${parsedRadius}m atau terdeteksi Fake GPS.`
                : `Reject attendance if phone GPS is outside ${parsedRadius}m radius or Fake GPS is detected.`}
            </p>
          </div>
          <div className="shrink-0">
            <ToggleSwitch
              checked={draft.enforceGeofence}
              onChange={(checked) => updateAndAutoSave({ enforceGeofence: checked }, true)}
            />
          </div>
        </div>

        {/* Row 2: Enforce Office Wi-Fi */}
        <div className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-[var(--hig-text)]">
              {isId ? "Wajib Wi-Fi Kantor" : t.office.enforceWifi}
            </div>
            <p className="text-[12.5px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
              {isId
                ? `Karyawan harus terhubung ke jaringan Wi-Fi ${storeLabel} saat memindai QR.`
                : `Employees must be connected to ${storeLabel}'s office Wi-Fi when scanning QR.`}
            </p>
          </div>
          <div className="shrink-0">
            <ToggleSwitch
              checked={draft.enforceWifiIp}
              onChange={(checked) => updateAndAutoSave({ enforceWifiIp: checked }, true)}
            />
          </div>
        </div>

        {/* Row 3: Auto-Sync Dynamic Public IP */}
        <div className="px-5 py-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13.5px] font-semibold text-[var(--hig-text)]">
                {isId ? "Auto-Sync IP Publik Dinamis" : "Auto-Sync Dynamic Public IP"}
              </span>
              <Badge tone={draft.autoSyncIp ? "green" : "neutral"}>
                {draft.autoSyncIp ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Off"}
              </Badge>
            </div>
            <p className="text-[12.5px] text-[var(--hig-text-secondary)] mt-0.5 tabular-nums">
              {isId ? "IP Tersinkron:" : "Synced IP:"}{" "}
              <strong className="font-semibold text-[var(--hig-text)]">
                {draft.officePublicIp || (isId ? "Belum terdeteksi" : "Not detected")}
              </strong>
              {lastSyncedAt && (
                <span>
                  {" "}
                  · {isId ? "Diperbarui:" : "Updated:"} {lastSyncedAt} WIB
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="whitespace-nowrap shrink-0"
              loading={detectingIp}
              onClick={() => void handleDetectIp()}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isId ? "Perbarui IP" : t.office.detectIp}</span>
            </Button>
            <ToggleSwitch checked={draft.autoSyncIp} onChange={handleToggleAutoSync} />
          </div>
        </div>

        {/* Row 4: Native Wi-Fi Hardware BSSID Fallback + LAN Detection */}
        <div className="px-5 py-4 space-y-3">
          <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13.5px] font-semibold text-[var(--hig-text)]">
                  {isId
                    ? "Fallback BSSID Wi-Fi Hardware (Aplikasi Native)"
                    : "Native Wi-Fi Hardware BSSID Fallback"}
                </span>
                <Badge tone={draft.allowBssidFallback ? "green" : "neutral"}>
                  {draft.allowBssidFallback ? (isId ? "Aktif" : "Active") : isId ? "Nonaktif" : "Off"}
                </Badge>
              </div>
              <p className="text-[12.5px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
                {isId
                  ? "Jika IP publik ISP berubah saat router restart, aplikasi native Flutter tetap mengizinkan presensi apabila MAC BSSID router Wi-Fi cocok (pisahkan koma untuk 2.4G/5G/Mesh)."
                  : "If your dynamic ISP IP rotates after a router reboot, the native Flutter app still verifies attendance when the Wi-Fi AP hardware BSSID matches (comma-separated for 2.4G/5G/Mesh)."}
              </p>
            </div>
            <div className="shrink-0">
              <ToggleSwitch
                checked={draft.allowBssidFallback}
                onChange={(checked) => updateAndAutoSave({ allowBssidFallback: checked }, true)}
              />
            </div>
          </div>

          {localNet && (
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--hig-text-secondary)] bg-[var(--hig-surface-subtle)] border border-[var(--hig-separator)] rounded-lg px-3 py-2">
              {localNet.connectionType === "wifi" ? (
                <Wifi className="w-3.5 h-3.5 text-[var(--hig-accent)] shrink-0" />
              ) : (
                <Network className="w-3.5 h-3.5 text-[var(--hig-accent)] shrink-0" />
              )}
              <span className="font-medium text-[var(--hig-text)]">
                {localNet.connectionType === "wifi"
                  ? isId
                    ? "Wi-Fi Terhubung"
                    : "Wi-Fi Connected"
                  : localNet.connectionType === "ethernet"
                  ? "Ethernet LAN"
                  : isId
                  ? "Jaringan Lokal"
                  : "Local Network"}
              </span>
              {localNet.localLanIp && (
                <span className="tabular-nums">· LAN IP: {localNet.localLanIp}</span>
              )}
              {localNet.wifiSsid && <span>· SSID: {localNet.wifiSsid}</span>}
              {localNet.wifiBssid && (
                <span className="tabular-nums">· BSSID: {localNet.wifiBssid}</span>
              )}
              {!localNet.wifiBssid && localNet.gatewayMac && (
                <span className="tabular-nums">
                  · Router MAC: {localNet.gatewayMac}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
            <input
              className="hig-input tabular-nums flex-1 min-w-[220px]"
              value={draft.officeWifiBssids}
              onChange={(e) => updateAndAutoSave({ officeWifiBssids: e.target.value }, false)}
              placeholder="aa:bb:cc:11:22:33, aa:bb:cc:11:22:34"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="whitespace-nowrap shrink-0"
              loading={detectingNet}
              onClick={() => void handleDetectLocalNetwork()}
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>{isId ? "Deteksi LAN / BSSID" : "Detect LAN / BSSID"}</span>
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
