import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, Network, RefreshCw, SlidersHorizontal, Wifi } from "lucide-react";
import { officeConfigService, organizationService } from "@/services";
import type { LocalNetworkInfo } from "@/domain/models";
import { formatTenantDisplay } from "@/services/organizationService";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { Field, Input, SettingRow } from "@/components/hig/Field";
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
  const lastSavedDraftRef = useRef<OfficeFormDraft>(draft);
  const saveSeqRef = useRef(0);
  latestDraftRef.current = draft;

  const persistDraft = useCallback(
    async (
      next: OfficeFormDraft,
      options: { revertOnError?: boolean; immediatePatch?: Partial<OfficeFormDraft> } = {}
    ) => {
      const { revertOnError = false, immediatePatch } = options;
      const seq = ++saveSeqRef.current;
      const prevSaved = lastSavedDraftRef.current;

      // For immediate toggle saves while another text field (e.g. BSSID or manual coordinates)
      // has an unsaved in-progress edit, merge the immediate patch onto lastSavedDraftRef for the
      // network payload so a half-typed text field cannot reject a toggle flip.
      const payloadDraft: OfficeFormDraft =
        immediatePatch && debounceTimerRef.current === null
          ? {
              ...next,
              ...(immediatePatch.officeWifiBssids === undefined &&
              next.officeWifiBssids !== prevSaved.officeWifiBssids
                ? { officeWifiBssids: prevSaved.officeWifiBssids }
                : {}),
              ...(immediatePatch.latitude === undefined &&
              immediatePatch.longitude === undefined &&
              (next.latitude !== prevSaved.latitude || next.longitude !== prevSaved.longitude)
                ? { latitude: prevSaved.latitude, longitude: prevSaved.longitude }
                : {}),
            }
          : next;

      const latText = payloadDraft.latitude.trim();
      const lngText = payloadDraft.longitude.trim();
      const bothCoordsEmpty = latText === "" && lngText === "";
      const oneCoordEmpty = (latText === "") !== (lngText === "");

      if (oneCoordEmpty) {
        // User is mid-way through entering manual coordinates; wait for both fields before saving
        setSaveState("idle");
        return;
      }

      const lat = bothCoordsEmpty ? 0 : parseFloat(latText);
      const lng = bothCoordsEmpty ? 0 : parseFloat(lngText);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        setSaveState("idle");
        if (revertOnError) {
          latestDraftRef.current = prevSaved;
          setDraft(prevSaved);
        }
        showToast(
          isId
            ? "Koordinat kantor tidak valid. Perubahan belum disimpan."
            : "Invalid office coordinates. Changes were not saved.",
          "error"
        );
        return;
      }

      const cleanTenant = payloadDraft.tenantName.trim() || (isId ? "Kantor Utama" : "Main Office");
      const cleanLoc = payloadDraft.locationLabel.trim() || null;
      const displayName = formatTenantDisplay(cleanTenant, cleanLoc);
      const orgChanged =
        cleanTenant !== (prevSaved.tenantName.trim() || (isId ? "Kantor Utama" : "Main Office")) ||
        cleanLoc !== (prevSaved.locationLabel.trim() || null);

      const parsedRadiusVal = parseInt(payloadDraft.radiusMeters, 10);
      const parsedMaxAccVal = parseInt(payloadDraft.maxGpsAccuracy, 10);

      setSaveState("saving");
      try {
        const tasks: Array<Promise<unknown>> = [
          officeConfigService.save({
            officeName: displayName,
            latitude: lat,
            longitude: lng,
            radiusMeters: Number.isFinite(parsedRadiusVal) ? parsedRadiusVal : 50,
            maxGpsAccuracy: Number.isFinite(parsedMaxAccVal) ? parsedMaxAccVal : 80,
            officePublicIp: payloadDraft.officePublicIp.trim() || null,
            officeWifiBssids: payloadDraft.officeWifiBssids.trim() || null,
            allowBssidFallback: payloadDraft.allowBssidFallback,
            autoSyncIp: payloadDraft.autoSyncIp,
            enforceGeofence: payloadDraft.enforceGeofence,
            enforceWifiIp: payloadDraft.enforceWifiIp,
          }),
        ];
        if (orgChanged) {
          tasks.unshift(organizationService.update({ name: cleanTenant, locationLabel: cleanLoc }));
        }
        await Promise.all(tasks);
        if (seq === saveSeqRef.current) {
          lastSavedDraftRef.current = payloadDraft;
          onTenantDisplayChange?.(displayName);
          setSaveState("saved");
        }
      } catch (err) {
        if (seq === saveSeqRef.current) {
          setSaveState("idle");
          if (revertOnError) {
            latestDraftRef.current = prevSaved;
            setDraft(prevSaved);
          }
          showToast(DomainError.fromUnknown(err).message, "error");
        }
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
        void persistDraft(next, { revertOnError: true, immediatePatch: patch });
      } else {
        setSaveState("saving");
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void persistDraft(latestDraftRef.current, { revertOnError: false });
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
        officeConfigService.get({ skipCache: true }),
        officeConfigService.detectLocalNetwork().catch(() => null),
      ]);
      if (detectedNet) setLocalNet(detectedNet);
      const isZeroPin =
        !Number.isFinite(cfg.latitude) ||
        !Number.isFinite(cfg.longitude) ||
        (Math.abs(cfg.latitude) < 0.0001 && Math.abs(cfg.longitude) < 0.0001);
      const loaded: OfficeFormDraft = {
        tenantName: orgInfo?.name || cfg.officeName,
        locationLabel: orgInfo?.locationLabel || "",
        latitude: isZeroPin ? "" : String(cfg.latitude),
        longitude: isZeroPin ? "" : String(cfg.longitude),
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
      lastSavedDraftRef.current = loaded;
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
      const discovered = Array.from(
        new Set(
          [...(info.wifiBssids ?? []), ...(info.wifiBssid ? [info.wifiBssid] : [])]
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        )
      );
      if (discovered.length > 0) {
        const existing = draft.officeWifiBssids
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const merged = Array.from(new Set([...existing, ...discovered]));
        updateAndAutoSave({ officeWifiBssids: merged.join(", ") }, true);
        showToast(
          discovered.length > 1
            ? isId
              ? `${discovered.length} BSSID Wi-Fi ditambahkan (${discovered.join(", ")})`
              : `${discovered.length} Wi-Fi BSSIDs added (${discovered.join(", ")})`
            : isId
            ? `BSSID Wi-Fi ditambahkan: ${discovered[0]}`
            : `Wi-Fi BSSID added: ${discovered[0]}`,
          "success"
        );
      } else if (info.wifiErrorHint === "windows_location_permission") {
        showToast(
          isId
            ? "Windows 11 memblokir pembacaan BSSID Wi-Fi. Buka Windows Settings → Privacy & security → Location → aktifkan 'Let desktop apps access your location', lalu klik Deteksi lagi."
            : "Windows 11 blocked Wi-Fi BSSID access. Enable Windows Settings → Privacy & security → Location → 'Let desktop apps access your location', then retry.",
          "info"
        );
      } else if (info.connectionType === "ethernet") {
        showToast(
          isId
            ? `Ethernet LAN terdeteksi (${info.localLanIp || "LAN"}). IP Publik otomatis selaras dengan router; masukkan BSSID Wi-Fi router secara manual jika perlu fallback.`
            : `Ethernet LAN detected (${info.localLanIp || "LAN"}). Public WAN IP works automatically; enter router Wi-Fi BSSID(s) manually for dynamic-IP fallback.`,
          "info"
        );
      } else {
        const isWin =
          typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
        showToast(
          isWin
            ? isId
              ? "BSSID Wi-Fi tidak tersedia dari Windows. Pastikan izin Lokasi desktop aktif di Windows Settings atau salin BSSID dari aplikasi Android karyawan."
              : "Wi-Fi BSSID unavailable from Windows. Enable Desktop Location permission in Windows Settings or copy BSSID from the Android employee app."
            : isId
            ? "BSSID Wi-Fi tidak tersedia dari OS (macOS membatasi BSSID tanpa izin Lokasi). Anda dapat menyalin BSSID dari aplikasi Android atau halaman router."
            : "Wi-Fi BSSID unavailable from OS (macOS redacts BSSID without Location Services). Copy it from the Android app or router admin page.",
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
  const rawLat = parseFloat(draft.latitude);
  const rawLng = parseFloat(draft.longitude);
  const pinUnconfigured =
    !Number.isFinite(rawLat) ||
    !Number.isFinite(rawLng) ||
    (Math.abs(rawLat) < 0.0001 && Math.abs(rawLng) < 0.0001);
  const mapLatitude = pinUnconfigured ? -6.2088 : rawLat;
  const mapLongitude = pinUnconfigured ? 106.8456 : rawLng;
  const storeLabel = formatTenantDisplay(
    draft.tenantName || (isId ? "Kantor Utama" : "Main Office"),
    draft.locationLabel
  );

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5">
      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {/* Interactive Apple-style Map + Geofence Slider Card */}
      <Card className="space-y-5">
        {pinUnconfigured && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[12.5px] border bg-warning-tint border-[var(--hig-orange)]/25 text-warning"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-snug">
              {isId
                ? "Lokasi kantor belum ditentukan. Karyawan tidak dapat presensi selama Geofence GPS aktif — cari alamat, gunakan Lokasi Saat Ini, atau klik/geser pin pada peta."
                : "Office location is not configured yet. Employees cannot punch in while GPS Geofence is enabled — search an address, use Current Location, or click/drag the map pin."}
            </span>
          </div>
        )}

        <MapLocationPicker
          latitude={mapLatitude}
          longitude={mapLongitude}
          radiusMeters={parsedRadius}
          officeName={storeLabel}
          searchPlaceholder={
            isId
              ? "Cari alamat, Plus Code (3MC5+X7), atau koordinat Google Maps..."
              : "Search address, Google Plus Code (3MC5+X7), or coordinates..."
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
            <label className="text-[13.5px] font-semibold text-ink">
              {isId ? "Radius Geofence GPS" : "GPS Geofence Radius"}
            </label>
            <span className="text-[14px] font-semibold text-accent tabular-nums">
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
          <div className="flex items-center justify-between text-[11.5px] text-subtle tabular-nums">
            <span>{isId ? "25m (Ketat)" : "25m (Strict)"}</span>
            <span>{isId ? "50m (Rekomendasi Toko)" : "50m (Recommended)"}</span>
            <span>120m</span>
            <span>{isId ? "200m (Area Luas)" : "200m (Wide Area)"}</span>
          </div>
        </div>

        {/* Tenant Name, Location & Optional Fine-Tuning Coordinates */}
        <div className="pt-3.5 border-t border-separator space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-[260px]">
              <Field label={isId ? "Nama Bisnis / Tenant" : "Business / Tenant Name"}>
                <Input
                  value={draft.tenantName}
                  onChange={(e) => updateAndAutoSave({ tenantName: e.target.value }, false)}
                  placeholder={isId ? "Nama bisnis Anda" : "Your business name"}
                />
              </Field>
              <Field label={isId ? "Lokasi / Cabang" : "Branch / Location"}>
                <Input
                  value={draft.locationLabel}
                  onChange={(e) => updateAndAutoSave({ locationLabel: e.target.value }, false)}
                  placeholder={isId ? "Nama cabang atau area" : "Branch or area"}
                />
              </Field>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {saveState === "saving" && (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{isId ? "Menyimpan..." : "Saving..."}</span>
                </span>
              )}
              {saveState === "saved" && (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-success font-medium">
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
              <Field label={t.office.latitude}>
                <Input
                  className="tabular-nums"
                  type="number"
                  step="any"
                  value={draft.latitude}
                  onChange={(e) => updateAndAutoSave({ latitude: e.target.value }, false)}
                />
              </Field>
              <Field label={t.office.longitude}>
                <Input
                  className="tabular-nums"
                  type="number"
                  step="any"
                  value={draft.longitude}
                  onChange={(e) => updateAndAutoSave({ longitude: e.target.value }, false)}
                />
              </Field>
              <Field label={t.office.maxGpsAccuracy}>
                <Input
                  className="tabular-nums"
                  type="number"
                  value={draft.maxGpsAccuracy}
                  onChange={(e) => updateAndAutoSave({ maxGpsAccuracy: e.target.value }, false)}
                />
              </Field>
              <Field label={t.office.publicIp}>
                <Input
                  className="tabular-nums"
                  value={draft.officePublicIp}
                  onChange={(e) => updateAndAutoSave({ officePublicIp: e.target.value }, false)}
                  placeholder="203.0.113.10"
                />
              </Field>
            </div>
          )}
        </div>
      </Card>

      {/* Grouped Native macOS Settings Card (All Toggles Auto-Save Immediately) */}
      <Card padding="none" className="divide-y divide-separator">
        <SettingRow
          title={isId ? "Wajib di Dalam Radius GPS" : t.office.enforceGeofence}
          description={
            isId
              ? `Batas jarak maksimal ${parsedRadius}m dari titik kantor.`
              : `Must be within ${parsedRadius}m of the office pin.`
          }
          action={
            <ToggleSwitch
              label={isId ? "Wajib di Dalam Radius GPS" : t.office.enforceGeofence}
              checked={draft.enforceGeofence}
              onChange={(checked) => updateAndAutoSave({ enforceGeofence: checked }, true)}
            />
          }
        />

        <SettingRow
          title={isId ? "Wajib Wi-Fi Kantor" : t.office.enforceWifi}
          description={
            isId
              ? `Hanya izinkan presensi dari jaringan Wi-Fi ${storeLabel}.`
              : `Require ${storeLabel} Wi-Fi when scanning.`
          }
          action={
            <ToggleSwitch
              label={isId ? "Wajib Wi-Fi Kantor" : t.office.enforceWifi}
              checked={draft.enforceWifiIp}
              onChange={(checked) => updateAndAutoSave({ enforceWifiIp: checked }, true)}
            />
          }
        />

        <SettingRow
          className="flex-wrap sm:flex-nowrap"
          title={isId ? "Auto-Sync IP Publik" : "Auto-Sync Public IP"}
          description={
            <span className="tabular-nums">
              {draft.officePublicIp || (isId ? "Belum terdeteksi" : "Not detected")}
              {lastSyncedAt && <span> · {lastSyncedAt}</span>}
            </span>
          }
          action={
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="whitespace-nowrap shrink-0"
                loading={detectingIp}
                onClick={() => void handleDetectIp()}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isId ? "Perbarui IP" : t.office.detectIp}</span>
              </Button>
              <ToggleSwitch
                label={isId ? "Auto-Sync IP Publik" : "Auto-Sync Public IP"}
                checked={draft.autoSyncIp}
                onChange={handleToggleAutoSync}
              />
            </>
          }
        />

        {/* Row 4: Router Wi-Fi BSSID Fallback */}
        <div className="px-5 py-4 space-y-3">
          <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13.5px] font-semibold text-ink">
                  {isId ? "Cadangan BSSID Router Wi-Fi" : "Wi-Fi Router BSSID Fallback"}
                </span>
              </div>
              <p className="text-[12.5px] text-muted mt-0.5">
                {isId
                  ? "Tetap verifikasi Wi-Fi kantor saat IP router berubah. Pisahkan beberapa BSSID dengan koma."
                  : "Keep verifying office Wi-Fi when router IP changes. Separate multiple BSSIDs with commas."}
              </p>
            </div>
            <div className="shrink-0">
              <ToggleSwitch
                label={isId ? "Cadangan BSSID Router Wi-Fi" : "Wi-Fi Router BSSID Fallback"}
                checked={draft.allowBssidFallback}
                onChange={(checked) => updateAndAutoSave({ allowBssidFallback: checked }, true)}
              />
            </div>
          </div>

          {localNet && (
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted bg-surface-alt border border-separator rounded-lg px-3 py-2">
              {localNet.connectionType === "wifi" ? (
                <Wifi className="w-3.5 h-3.5 text-accent shrink-0" />
              ) : (
                <Network className="w-3.5 h-3.5 text-accent shrink-0" />
              )}
              <span className="font-medium text-ink">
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
