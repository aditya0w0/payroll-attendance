import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  CheckCircle2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Wifi,
  MapPin,
} from "lucide-react";
import type { AttendanceRecordItem, OfficeConfig, QrChallengeResponse } from "@/domain/models";
import {
  attendanceService,
  officeConfigService,
  organizationService,
  qrTerminalService,
} from "@/services";
import { DomainError } from "@/core/errors";
import { setAppFullscreen } from "@/core/platform";
import { usePreferences } from "@/state/PreferencesContext";
import { formatIdr, formatTime } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Badge } from "@/components/hig/Badge";
import { ErrorBanner } from "@/components/hig/EmptyState";

export function QrTerminalView({ refreshSignal }: { refreshSignal: number }) {
  const { locale } = usePreferences();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const kioskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clockOffsetMsRef = useRef<number>(0);
  const fetchInFlightRef = useRef<boolean>(false);

  const [challenge, setChallenge] = useState<QrChallengeResponse | null>(null);
  const [workspaceLabel, setWorkspaceLabel] = useState("AiraPay");
  const [orgTimezone, setOrgTimezone] = useState("Asia/Jakarta");
  const [officeConfig, setOfficeConfig] = useState<OfficeConfig | null>(null);
  const [recentScans, setRecentScans] = useState<AttendanceRecordItem[]>([]);
  const [secondsLeft, setSecondsLeft] = useState<number>(15);
  const [totalTtl, setTotalTtl] = useState<number>(15);
  const [clockText, setClockText] = useState<string>("--:--:--");
  const [error, setError] = useState<string | null>(null);
  const [kioskMode, setKioskMode] = useState(false);
  const kioskModeRef = useRef(false);
  kioskModeRef.current = kioskMode;
  const lastRetryAtRef = useRef(0);

  const isId = locale === "id";

  const formatBusinessDate = useCallback((tz: string, date: Date = new Date()) => {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
    } catch {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
    }
  }, []);

  const fetchToken = useCallback(async () => {
    if (fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    try {
      const res = await qrTerminalService.getActiveChallenge();
      setError(null);
      setChallenge((prev) => (prev?.token === res.token && prev?.expiresAt === res.expiresAt ? prev : res));
      const serverAnchor = res.serverTime || res.issuedAt;
      const serverNowMs = serverAnchor ? new Date(serverAnchor).getTime() : Date.now();
      if (Number.isFinite(serverNowMs)) {
        clockOffsetMsRef.current = serverNowMs - Date.now();
      }
      const issued = new Date(res.issuedAt).getTime();
      const expires = new Date(res.expiresAt).getTime();
      const ttl = Math.max(5, Math.round((expires - issued) / 1000));
      const syncedNow = Date.now() + clockOffsetMsRef.current;
      const remaining = Math.max(0, Math.ceil((expires - syncedNow) / 1000));
      setTotalTtl(ttl);
      setSecondsLeft(remaining);
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
    } finally {
      fetchInFlightRef.current = false;
    }
  }, []);

  const fetchMeta = useCallback(async () => {
    try {
      const [org, cfg] = await Promise.all([
        organizationService.get().catch(() => null),
        officeConfigService.get().catch(() => null),
      ]);
      const tz = org?.timezone || orgTimezone;
      if (org?.timezone) setOrgTimezone(org.timezone);
      if (org?.displayName) {
        setWorkspaceLabel(org.displayName);
      } else if (cfg?.officeName) {
        setWorkspaceLabel(cfg.officeName);
      }
      if (cfg) setOfficeConfig(cfg);

      const todayBusiness = formatBusinessDate(tz, new Date(Date.now() + clockOffsetMsRef.current));
      const recs = await attendanceService.list({ shiftDate: todayBusiness }).catch(() => []);
      setRecentScans(recs.slice(0, 8));
    } catch {
      // Non-blocking
    }
  }, [formatBusinessDate, orgTimezone]);

  useEffect(() => {
    void fetchToken();
    void fetchMeta();
  }, [fetchToken, fetchMeta, refreshSignal]);

  // Draw crisp hi-DPI QR code on whichever canvas is currently active
  useEffect(() => {
    if (!challenge?.token) return;
    const targetCanvas = kioskMode ? kioskCanvasRef.current : canvasRef.current;
    if (!targetCanvas) return;

    QRCode.toCanvas(targetCanvas, challenge.token, {
      width: kioskMode ? 640 : 512,
      margin: 2,
      errorCorrectionLevel: "H",
      color: {
        dark: "#1D1D1F",
        light: "#FFFFFF",
      },
    }).catch(() => {});
  }, [challenge, kioskMode]);

  useEffect(() => {
    const updateClock = () => {
      const syncedDate = new Date(Date.now() + clockOffsetMsRef.current);
      try {
        setClockText(
          syncedDate.toLocaleTimeString("en-GB", {
            timeZone: orgTimezone,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
        );
      } catch {
        setClockText(
          syncedDate.toLocaleTimeString("en-GB", {
            timeZone: "Asia/Jakarta",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
        );
      }
    };
    updateClock();
    const timer = setInterval(() => {
      updateClock();
      const nowMs = Date.now();
      if (!challenge) {
        // Auto-retry with 5s backoff when offline/disconnected on initial load
        if (!fetchInFlightRef.current && nowMs - lastRetryAtRef.current >= 5000) {
          lastRetryAtRef.current = nowMs;
          void fetchToken();
        }
        return;
      }
      const syncedNow = nowMs + clockOffsetMsRef.current;
      const remaining = Math.max(
        0,
        Math.ceil((new Date(challenge.expiresAt).getTime() - syncedNow) / 1000)
      );
      setSecondsLeft(remaining);
      if (!fetchInFlightRef.current) {
        // Poll every 2.5s while healthy so burned tokens rotate immediately for queued employees
        const minGap = error ? 5000 : remaining <= 1 ? 1000 : 2500;
        if (nowMs - lastRetryAtRef.current >= minGap) {
          lastRetryAtRef.current = nowMs;
          void fetchToken();
          if (remaining <= 1) {
            void fetchMeta();
          }
        }
      }
    }, 1000);
    const onOnline = () => {
      lastRetryAtRef.current = Date.now();
      void fetchToken();
      void fetchMeta();
    };
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [challenge, error, fetchToken, fetchMeta, orgTimezone]);

  const enterKioskMode = useCallback(async () => {
    setKioskMode(true);
    await setAppFullscreen(true);
  }, []);

  const exitKioskMode = useCallback(async () => {
    setKioskMode(false);
    await setAppFullscreen(false);
  }, []);

  // Escape exits Fullscreen Kiosk Mode cleanly; unmount guarantees fullscreen release
  useEffect(() => {
    if (!kioskMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void exitKioskMode();
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement && !("__TAURI_INTERNALS__" in window)) {
        setKioskMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [kioskMode, exitKioskMode]);

  useEffect(() => {
    return () => {
      if (kioskModeRef.current) {
        void setAppFullscreen(false);
      }
    };
  }, []);

  // SVG countdown ring math
  const ringRadius = 16;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringRatio = Math.max(0, Math.min(1, secondsLeft / Math.max(1, totalTtl)));
  const ringOffset = ringCircumference * (1 - ringRatio);

  // =========================================================================
  // PURE QR-ONLY FULLSCREEN KIOSK OVERLAY (Hides sidebar, toolbar & logs)
  // =========================================================================
  if (kioskMode) {
    return (
      <div className="fixed inset-0 z-[200] bg-[var(--hig-bg)] text-[var(--hig-text)] flex flex-col items-center justify-center p-6 sm:p-10 select-none">
        {/* Discreet top-right exit button */}
        <button
          type="button"
          onClick={() => void exitKioskMode()}
          className="fixed top-6 right-6 z-10 inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[var(--hig-surface)] border border-[var(--hig-border)] text-[12px] font-medium text-[var(--hig-text-secondary)] hover:text-[var(--hig-text)] opacity-60 hover:opacity-100 transition-opacity shadow-sm"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>{isId ? "Keluar Kiosk (Esc)" : "Exit Kiosk (Esc)"}</span>
        </button>

        {/* Giant viewport-scaled QR code ONLY */}
        <div className="flex flex-col items-center justify-center gap-7 w-full max-w-[92vw]">
          <div
            className="relative flex items-center justify-center p-5 sm:p-7 rounded-[28px] bg-white border border-black/10 shadow-2xl"
            style={{
              width: "min(66vh, 66vw, 580px)",
              height: "min(66vh, 66vw, 580px)",
            }}
          >
            <canvas
              ref={kioskCanvasRef}
              className="w-full h-full rounded-xl"
              style={{ imageRendering: "pixelated" }}
            />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[var(--hig-accent)] text-white flex items-center justify-center shadow-lg ring-[6px] ring-white">
                <Shield className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.2]" />
              </div>
            </div>
            {(error || (challenge && secondsLeft === 0)) && (
              <div className="absolute inset-0 rounded-[28px] bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                <span className="text-[15px] font-semibold">
                  {error
                    ? isId
                      ? "Koneksi Terputus — Menyambungkan Ulang..."
                      : "Connection Lost — Reconnecting..."
                    : isId
                    ? "Memperbarui Kode QR..."
                    : "Refreshing QR Code..."}
                </span>
                <span className="text-[12px] text-white/70 max-w-xs">
                  {error || (isId ? "Mohon tunggu sebentar." : "Please wait a moment.")}
                </span>
              </div>
            )}
          </div>

          {/* Minimal status strip beneath the QR */}
          <div className="flex items-center justify-center flex-wrap gap-5 px-5 py-3 rounded-2xl bg-[var(--hig-surface)] border border-[var(--hig-border)] shadow-sm">
            <Badge tone="blue">{workspaceLabel}</Badge>

            <div className="h-5 w-px bg-[var(--hig-separator)]" />

            <div className="flex items-center gap-2.5">
              <svg width="32" height="32" viewBox="0 0 40 40" className="-rotate-90 shrink-0">
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--hig-pill)"
                  strokeWidth="4"
                />
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--hig-accent)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <span className="text-[15px] font-bold text-[var(--hig-accent)] tabular-nums">
                {secondsLeft}s
              </span>
            </div>

            <div className="h-5 w-px bg-[var(--hig-separator)]" />

            <div className="text-[15px] font-semibold tabular-nums text-[var(--hig-text)]">
              {clockText} WIB
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // BALANCED WIDE-SCREEN DASHBOARD VIEW (Normal Non-Kiosk Mode)
  // =========================================================================
  return (
    <div className="space-y-5">
      {error && (
        <ErrorBanner
          message={error}
          onRetry={fetchToken}
          retryLabel={isId ? "Coba Lagi" : "Retry"}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Generously Scaled Primary QR Terminal Card */}
        <Card padding="lg" className="xl:col-span-7 text-center space-y-6">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <Badge tone="blue">{workspaceLabel}</Badge>
            <Badge tone="green">
              {isId ? "Anti-Foto · Anti-Fake-GPS · Anti-Joki" : "Anti-Photo · Anti-Spoof · Anti-Proxy"}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-[24px] font-bold tracking-tight">
              {isId ? "Terminal QR Kiosk Live" : "Live Kiosk QR Terminal"}
            </h2>
            <p className="text-[13.5px] text-[var(--hig-text-secondary)] max-w-lg mx-auto leading-relaxed">
              {isId
                ? "Karyawan cukup scan QR di bawah dari HP terikat. Token berubah otomatis setiap 15 detik dan langsung hangus setelah sekali scan."
                : "Employees scan the code below from their bound mobile device. Tokens rotate every 15 seconds and burn immediately after one scan."}
            </p>
          </div>

          {/* Crisp Scaled QR Container with Centered Shield */}
          <div className="flex justify-center">
            <div className="relative inline-flex p-5 rounded-3xl bg-white border border-[var(--hig-border)] shadow-md">
              <canvas
                ref={canvasRef}
                className="w-[240px] h-[240px] sm:w-[290px] sm:h-[290px] 2xl:w-[340px] 2xl:h-[340px] rounded-xl"
                style={{ imageRendering: "pixelated" }}
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-12 h-12 rounded-xl bg-[var(--hig-accent)] text-white flex items-center justify-center shadow-md ring-4 ring-white">
                  <Shield className="w-6 h-6 stroke-[2.2]" />
                </div>
              </div>
            </div>
          </div>

          {/* Countdown Ring + Live Server Clock */}
          <div className="flex items-center justify-center gap-8 pt-1">
            <div className="flex items-center gap-3 text-left">
              <svg width="42" height="42" viewBox="0 0 40 40" className="-rotate-90 shrink-0">
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--hig-pill)"
                  strokeWidth="3.5"
                />
                <circle
                  cx="20"
                  cy="20"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--hig-accent)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <div>
                <div className="text-[11.5px] text-[var(--hig-text-secondary)]">
                  {isId ? "Token berganti dalam" : "Refreshes in"}
                </div>
                <div className="text-[15px] font-bold text-[var(--hig-accent)] tabular-nums">
                  {secondsLeft} {isId ? "detik" : "sec"}
                </div>
              </div>
            </div>

            <div className="h-9 w-px bg-[var(--hig-separator)]" />

            <div className="text-left">
              <div className="text-[11.5px] text-[var(--hig-text-secondary)]">
                {isId ? "Waktu Server Toko" : "Store Server Time"}
              </div>
              <div className="text-[15px] font-bold tabular-nums">{clockText} WIB</div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-center gap-3 pt-1 flex-wrap">
            <Button variant="secondary" onClick={fetchToken}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isId ? "Refresh Token" : "Refresh Token"}</span>
            </Button>
            <Button variant="primary" onClick={() => void enterKioskMode()}>
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{isId ? "Mode Fullscreen Kiosk (QR Saja)" : "Fullscreen Kiosk Mode (QR Only)"}</span>
            </Button>
          </div>
        </Card>

        {/* Right 5 cols: Active Anti-Spoofing Shield + Live Recent Scans */}
        <div className="xl:col-span-5 space-y-5">
          {/* Active Anti-Spoofing Protection Status */}
          <Card padding="md" className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--hig-green)]" />
                <h3 className="text-[13.5px] font-semibold">
                  {isId ? "Proteksi Anti-Spoofing Aktif" : "Active Anti-Spoofing Shield"}
                </h3>
              </div>
              <Badge tone="green">{isId ? "Terlindungi" : "Protected"}</Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2.5 text-[12.5px]">
              <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                <span className="flex items-center gap-2 text-[var(--hig-text-secondary)]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--hig-green)] shrink-0" />
                  <span>{isId ? "QR Dinamis 15s (Sekali Pakai)" : "15s Single-Use Tenant QR"}</span>
                </span>
                <span className="font-semibold text-[var(--hig-green)]">ON</span>
              </div>

              <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                <span className="flex items-center gap-2 text-[var(--hig-text-secondary)]">
                  <MapPin className="w-3.5 h-3.5 text-[var(--hig-accent)] shrink-0" />
                  <span>{isId ? "Geofence & Anti-Fake-GPS" : "Geofence & Anti-Fake-GPS"}</span>
                </span>
                <span
                  className={`font-semibold ${
                    officeConfig?.enforceGeofence ?? true
                      ? "text-[var(--hig-green)]"
                      : "text-[var(--hig-text-tertiary)]"
                  }`}
                >
                  {officeConfig?.enforceGeofence ?? true
                    ? `${officeConfig?.radiusMeters ?? 50}m`
                    : "OFF"}
                </span>
              </div>

              <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                <span className="flex items-center gap-2 text-[var(--hig-text-secondary)]">
                  <Wifi className="w-3.5 h-3.5 text-[var(--hig-accent)] shrink-0" />
                  <span>{isId ? "Validasi WiFi IP Toko" : "Trusted Office WiFi IP"}</span>
                </span>
                <span
                  className={`font-semibold ${
                    officeConfig?.enforceWifiIp
                      ? "text-[var(--hig-green)]"
                      : "text-[var(--hig-text-tertiary)]"
                  }`}
                >
                  {officeConfig?.enforceWifiIp ? "ON" : "OFF"}
                </span>
              </div>

              <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                <span className="flex items-center gap-2 text-[var(--hig-text-secondary)]">
                  <Smartphone className="w-3.5 h-3.5 text-[var(--hig-green)] shrink-0" />
                  <span>{isId ? "Kunci 1 HP & Anti-Titip Absen" : "Device Lock & Anti-Buddy-Punch"}</span>
                </span>
                <span className="font-semibold text-[var(--hig-green)]">ON</span>
              </div>
            </div>
          </Card>

          {/* Recent Scan Activity Card */}
          <Card padding="none">
            <div className="px-5 py-3.5 border-b border-[var(--hig-separator)] flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold">
                {isId ? "Aktivitas Scan Terbaru" : "Recent Scan Activity"}
              </h3>
              <span className="text-[11px] text-[var(--hig-text-tertiary)]">
                {isId ? "Sinkron otomatis real-time" : "Auto-synced in real time"}
              </span>
            </div>

            {recentScans.length === 0 ? (
              <div className="px-5 py-10 text-center text-[12.5px] text-[var(--hig-text-secondary)]">
                {isId ? "Belum ada aktivitas scan hari ini." : "No scan activity recorded today yet."}
              </div>
            ) : (
              <div className="divide-y divide-[var(--hig-separator)]">
                {recentScans.map((rec) => {
                  const isLate = rec.lateMinutes > 0;
                  return (
                    <div
                      key={rec.id}
                      className="px-5 py-3 flex items-center justify-between gap-3 text-[13px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isLate ? "bg-[var(--hig-orange)]" : "bg-[var(--hig-green)]"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{rec.employee.fullName}</div>
                          <div className="text-[11.5px] text-[var(--hig-text-secondary)]">
                            {rec.checkOutTime
                              ? isId
                                ? "Absen Pulang"
                                : "Check Out"
                              : isId
                              ? "Absen Masuk"
                              : "Check In"}{" "}
                            · {formatTime(rec.checkOutTime || rec.checkInTime, locale)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                        <Badge tone={isLate ? "orange" : "green"}>
                          {isLate
                            ? `${isId ? "Telat" : "Late"} ${rec.lateMinutes}m`
                            : isId
                            ? "Tepat Waktu"
                            : "On Time"}
                        </Badge>
                        {rec.lateDeduction > 0 && (
                          <span className="text-[12px] font-semibold text-[var(--hig-red)]">
                            -{formatIdr(rec.lateDeduction)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
