import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Copy,
  Maximize2,
  Minimize2,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from "lucide-react";
import type { AttendanceRecordItem, QrChallengeResponse } from "@/domain/models";
import {
  attendanceService,
  officeConfigService,
  organizationService,
  qrTerminalService,
} from "@/services";
import type {
  CreatedKioskDisplayResponse,
  KioskDisplayTokenItem,
} from "@/services/qrTerminalService";
import { DomainError } from "@/core/errors";
import { setAppFullscreen } from "@/core/platform";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatDurationMinutes, formatIdr, formatTime } from "@/i18n";
import { formatTenantDisplay } from "@/services/organizationService";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Badge } from "@/components/hig/Badge";
import { Sheet } from "@/components/hig/Sheet";
import { ErrorBanner } from "@/components/hig/EmptyState";
import { QrCodeImage } from "@/components/hig/QrCodeImage";

export function QrTerminalView({ refreshSignal }: { refreshSignal: number }) {
  const { locale } = usePreferences();
  const { showToast } = useToast();
  const clockOffsetMsRef = useRef<number>(0);
  const fetchInFlightRef = useRef<boolean>(false);

  const [challenge, setChallenge] = useState<QrChallengeResponse | null>(null);
  const [workspaceLabel, setWorkspaceLabel] = useState("AiraPay");
  const [orgTimezone, setOrgTimezone] = useState("Asia/Jakarta");
  const [recentScans, setRecentScans] = useState<AttendanceRecordItem[]>([]);
  const [displays, setDisplays] = useState<KioskDisplayTokenItem[]>([]);
  const [pairSheetOpen, setPairSheetOpen] = useState(false);
  const [displayLabelInput, setDisplayLabelInput] = useState("Tablet Lobby");
  const [creatingDisplay, setCreatingDisplay] = useState(false);
  const [newlyPairedDisplay, setNewlyPairedDisplay] = useState<CreatedKioskDisplayResponse | null>(null);
  const lastTokenRef = useRef<string | null>(null);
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

  const fetchRecentScans = useCallback(
    async (tzOverride?: string) => {
      try {
        const tz = tzOverride || orgTimezone;
        const todayBusiness = formatBusinessDate(tz, new Date(Date.now() + clockOffsetMsRef.current));
        const recs = await attendanceService.list({ shiftDate: todayBusiness }).catch(() => []);
        setRecentScans(recs.slice(0, 8));
      } catch {
        // Non-blocking
      }
    },
    [formatBusinessDate, orgTimezone]
  );

  const fetchToken = useCallback(async () => {
    if (fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    try {
      const res = await qrTerminalService.getActiveChallenge();
      setError(null);
      const tokenChanged = lastTokenRef.current !== null && lastTokenRef.current !== res.token;
      lastTokenRef.current = res.token;
      setChallenge((prev) => (prev?.token === res.token && prev?.expiresAt === res.expiresAt ? prev : res));
      if (tokenChanged) {
        void fetchRecentScans();
      }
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
  }, [fetchRecentScans]);

  const fetchDisplays = useCallback(async () => {
    try {
      const list = await qrTerminalService.listDisplayTokens();
      setDisplays(list.filter((d) => d.isActive));
    } catch {
      // Non-blocking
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
      if (org?.name) {
        setWorkspaceLabel(formatTenantDisplay(org.name, org.locationLabel));
      } else if (cfg?.officeName) {
        setWorkspaceLabel(cfg.officeName.replace(/\s*—\s*/g, " · "));
      }
      await Promise.all([fetchRecentScans(tz), fetchDisplays()]);
    } catch {
      // Non-blocking
    }
  }, [fetchDisplays, fetchRecentScans, orgTimezone]);

  const handleCreateDisplay = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = displayLabelInput.trim();
    if (label.length < 2) return;
    setCreatingDisplay(true);
    try {
      const created = await qrTerminalService.createDisplayToken({ label });
      setNewlyPairedDisplay(created);
      await fetchDisplays();
      showToast(
        isId ? `Display "${label}" siap dihubungkan.` : `Display "${label}" ready to pair.`,
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setCreatingDisplay(false);
    }
  };

  const handleRevokeDisplay = async (id: string, label: string) => {
    try {
      await qrTerminalService.revokeDisplayToken(id);
      await fetchDisplays();
      showToast(
        isId ? `Display "${label}" dicabut.` : `Display "${label}" revoked.`,
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(isId ? `${label} disalin.` : `${label} copied.`, "success");
    } catch {
      showToast(text, "info");
    }
  };

  useEffect(() => {
    void fetchToken();
    void fetchMeta();
  }, [fetchToken, fetchMeta, refreshSignal]);

  const tzLabel =
    orgTimezone === "Asia/Jakarta"
      ? "WIB"
      : orgTimezone === "Asia/Makassar"
      ? "WITA"
      : orgTimezone === "Asia/Jayapura"
      ? "WIT"
      : orgTimezone;

  const challengeRef = useRef(challenge);
  challengeRef.current = challenge;
  const errorRef = useRef(error);
  errorRef.current = error;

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
      const activeChallenge = challengeRef.current;
      if (!activeChallenge) {
        // Auto-retry with 6s backoff when offline/disconnected on initial load
        if (!fetchInFlightRef.current && !document.hidden && nowMs - lastRetryAtRef.current >= 6000) {
          lastRetryAtRef.current = nowMs;
          void fetchToken();
        }
        return;
      }
      const syncedNow = nowMs + clockOffsetMsRef.current;
      const remaining = Math.max(
        0,
        Math.ceil((new Date(activeChallenge.expiresAt).getTime() - syncedNow) / 1000)
      );
      setSecondsLeft(remaining);
      if (!fetchInFlightRef.current && !document.hidden) {
        // Rotate immediately on expiry; otherwise poll every 5s to catch single-use scan burns
        // without hammering Vercel Functions (cuts invocations ~55-65%)
        const minGap = errorRef.current ? 6000 : remaining === 0 ? 1000 : 5000;
        if (nowMs - lastRetryAtRef.current >= minGap) {
          lastRetryAtRef.current = nowMs;
          void fetchToken();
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
  }, [fetchToken, fetchMeta, orgTimezone]);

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
  // PURE QR-ONLY FULLSCREEN KIOSK OVERLAY (Portaled to document.body so parent
  // space-y-6 / overflow-y-auto never offset or clip the fullscreen layer)
  // =========================================================================
  if (kioskMode && typeof document !== "undefined") {
    return createPortal(
      <div className="fixed inset-0 m-0 z-[9999] bg-canvas text-ink flex flex-col items-center justify-center p-6 sm:p-10 select-none">
        {/* Discreet top-right exit button */}
        <button
          type="button"
          onClick={() => void exitKioskMode()}
          className="fixed top-6 right-6 z-10 inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-surface border border-line text-[12px] font-medium text-muted hover:text-ink opacity-80 hover:opacity-100 transition-opacity shadow-sm"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>{isId ? "Keluar Kiosk (Esc)" : "Exit Kiosk (Esc)"}</span>
        </button>

        {/* Giant viewport-scaled QR code ONLY */}
        <div className="flex flex-col items-center justify-center gap-7 w-full max-w-[92vw]">
          <div
            className="relative flex items-center justify-center p-5 sm:p-7 rounded-2xl bg-white border border-line shadow-2xl"
            style={{
              width: "min(66vh, 66vw, 580px)",
              height: "min(66vh, 66vw, 580px)",
            }}
          >
            <QrCodeImage
              value={challenge?.token ?? ""}
              fallbackSrc={challenge?.qrDataUrl}
              alt="Live Kiosk QR"
              errorCorrectionLevel="H"
              className="w-full h-full rounded-xl"
            />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-accent-solid text-white flex items-center justify-center shadow-lg ring-[6px] ring-white">
                <Shield className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.2]" aria-hidden="true" />
              </div>
            </div>
            {(error || (challenge && secondsLeft === 0)) && (
              <div className="absolute inset-0 rounded-2xl bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                <span className="text-[15px] font-semibold">
                  {error
                    ? isId
                      ? "Koneksi terputus, menyambungkan ulang..."
                      : "Connection lost, reconnecting..."
                    : isId
                    ? "Memperbarui kode QR..."
                    : "Refreshing QR code..."}
                </span>
                <span className="text-[12px] text-white/70 max-w-xs">
                  {error || (isId ? "Mohon tunggu sebentar." : "Please wait a moment.")}
                </span>
              </div>
            )}
          </div>

          {/* Minimal status strip beneath the QR */}
          <div className="flex items-center justify-center flex-wrap gap-5 px-5 py-3 rounded-2xl bg-surface border border-line shadow-sm">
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
              <span className="text-[15px] font-bold text-accent tabular-nums">
                {secondsLeft}s
              </span>
            </div>

            <div className="h-5 w-px bg-[var(--hig-separator)]" />

            <div className="text-[15px] font-semibold tabular-nums text-ink">
              {clockText} {tzLabel}
            </div>
          </div>
        </div>
      </div>,
      document.body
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
        {/* Left 7 cols: Clean Primary QR Terminal Card */}
        <Card padding="lg" className="xl:col-span-7 text-center space-y-6">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <Badge tone="blue">{workspaceLabel}</Badge>
          </div>

          <h2 className="text-[22px] font-bold tracking-tight">
            {isId ? "QR Presensi" : "Attendance QR"}
          </h2>

          {/* Crisp Scaled QR Container with Centered Shield */}
          <div className="flex justify-center">
            <div className="relative inline-flex p-5 rounded-3xl bg-white border border-line shadow-md">
              <QrCodeImage
                value={challenge?.token ?? ""}
                fallbackSrc={challenge?.qrDataUrl}
                alt="Live Attendance QR"
                errorCorrectionLevel="H"
                className="w-[240px] h-[240px] sm:w-[290px] sm:h-[290px] 2xl:w-[340px] 2xl:h-[340px] rounded-xl"
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-12 h-12 rounded-xl bg-accent text-white flex items-center justify-center shadow-md ring-4 ring-white">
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
                <div className="text-[11.5px] text-muted">
                  {isId ? "Ganti kode" : "Refreshes in"}
                </div>
                <div className="text-[15px] font-bold text-accent tabular-nums">
                  {secondsLeft}s
                </div>
              </div>
            </div>

            <div className="h-9 w-px bg-[var(--hig-separator)]" />

            <div className="text-left">
              <div className="text-[11.5px] text-muted">
                {isId ? "Waktu server" : "Server time"}
              </div>
              <div className="text-[15px] font-bold tabular-nums">{clockText} {tzLabel}</div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-center gap-3 pt-1 flex-wrap">
            <Button variant="secondary" onClick={fetchToken}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isId ? "Perbarui QR" : "Refresh QR"}</span>
            </Button>
            <Button variant="primary" onClick={() => void enterKioskMode()}>
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{isId ? "Layar Penuh Kiosk" : "Fullscreen Kiosk"}</span>
            </Button>
          </div>
        </Card>

        {/* Right 5 cols: Live Recent Scans + Paired Dedicated QR Displays */}
        <div className="xl:col-span-5 space-y-5">
          <Card padding="none">
            <div className="px-5 py-3.5 border-b border-separator flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold">
                {isId ? "Scan Terbaru" : "Recent Scans"}
              </h3>
              <span className="text-[11px] text-subtle">
                {isId ? "Hari ini" : "Today"}
              </span>
            </div>

            {recentScans.length === 0 ? (
              <div className="px-5 py-10 text-center text-[12.5px] text-muted">
                {isId ? "Belum ada aktivitas scan hari ini." : "No scan activity recorded today yet."}
              </div>
            ) : (
              <div className="divide-y divide-separator">
                {recentScans.map((rec) => {
                  const isLate = rec.lateMinutes > 0;
                  return (
                    <div
                      key={rec.id}
                      className="px-5 py-3 flex items-center justify-between gap-3 text-[13px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{rec.employee.fullName}</div>
                          <div className="text-[11.5px] text-muted">
                            {rec.checkOutTime
                              ? isId
                                ? "Absen Pulang"
                                : "Check Out"
                              : isId
                              ? "Absen Masuk"
                              : "Check In"}{" "}
                            · {formatTime(rec.checkOutTime || rec.checkInTime, locale, orgTimezone)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                        <Badge tone={isLate ? "orange" : "green"}>
                          {isLate
                            ? `${isId ? "Telat" : "Late"} ${formatDurationMinutes(rec.lateMinutes, locale)}`
                            : isId
                            ? "Tepat Waktu"
                            : "On Time"}
                        </Badge>
                        {rec.status !== "CHECKED_IN" && rec.lateDeduction > 0 && (
                          <span className="text-[12px] font-semibold text-danger">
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

          {/* Dedicated Dumb QR Displays (Standalone Tablet APK & Web /kiosk) */}
          <Card padding="none">
            <div className="px-5 py-3.5 border-b border-separator flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MonitorSmartphone className="w-4 h-4 text-accent shrink-0" />
                <h3 className="text-[13.5px] font-semibold truncate">
                  {isId ? "Layar QR Terpisah (Tablet / TV)" : "Dedicated QR Displays"}
                </h3>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setNewlyPairedDisplay(null);
                  setDisplayLabelInput(isId ? "Tablet Lobby" : "Lobby Tablet");
                  setPairSheetOpen(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isId ? "Hubungkan" : "Pair Display"}</span>
              </Button>
            </div>

            {displays.length === 0 ? (
              <div className="px-5 py-6 text-[12.5px] text-muted leading-relaxed">
                {isId
                  ? "Cerminkan QR aktif ke tablet, TV, atau monitor khusus tanpa login Admin. Hanya menampilkan QR — aman untuk ditaruh di pintu masuk."
                  : "Mirror live rotating QR to a dedicated tablet, TV, or lobby monitor without an Admin login. Read-only display token can be revoked anytime."}
              </div>
            ) : (
              <div className="divide-y divide-separator">
                {displays.map((d) => (
                  <div
                    key={d.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-[12.5px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-ink truncate">{d.label}</div>
                      <div className="text-[11px] text-muted tabular-nums">
                        {d.codePrefix}
                        {d.lastSeenAt
                          ? ` · ${isId ? "Aktif" : "Seen"} ${formatTime(d.lastSeenAt, locale, orgTimezone)}`
                          : ` · ${isId ? "Menunggu koneksi" : "Waiting"}`}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleRevokeDisplay(d.id, d.label)}
                      title={isId ? "Cabut Akses Display" : "Revoke Display"}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-danger" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Pair Dedicated QR Display Sheet */}
      <Sheet
        open={pairSheetOpen}
        onClose={() => setPairSheetOpen(false)}
        title={isId ? "Hubungkan Layar QR Terpisah" : "Pair Dedicated QR Display"}
        footer={
          newlyPairedDisplay ? (
            <Button variant="primary" onClick={() => setPairSheetOpen(false)}>
              {isId ? "Selesai" : "Done"}
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setPairSheetOpen(false)}>
                {isId ? "Batal" : "Cancel"}
              </Button>
              <Button
                type="submit"
                form="pair-kiosk-form"
                variant="primary"
                loading={creatingDisplay}
              >
                {isId ? "Buat Token Display" : "Generate Display Token"}
              </Button>
            </>
          )
        }
      >
        {newlyPairedDisplay ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-surface-alt border border-separator p-4 text-center space-y-3">
              <div className="text-[12.5px] font-semibold text-ink">
                {isId
                  ? `Pindai QR ini dari aplikasi AiraPay QR Kiosk (${newlyPairedDisplay.display.label})`
                  : `Scan this QR from AiraPay QR Kiosk app (${newlyPairedDisplay.display.label})`}
              </div>
              <div className="flex justify-center">
                <div className="p-3 rounded-2xl bg-white border border-line inline-flex">
                  <QrCodeImage
                    value={newlyPairedDisplay.pairingPayload}
                    alt="Kiosk Pairing QR"
                    errorCorrectionLevel="M"
                    className="w-[210px] h-[210px] rounded-lg"
                  />
                </div>
              </div>
              <p className="text-[11.5px] text-muted leading-relaxed">
                {isId
                  ? "Atau buka link Kiosk Web di browser tablet / iPad / TV lalu tekan Layar Penuh. Token ini hanya ditampilkan sekali."
                  : "Or open the Web Kiosk URL in any tablet / iPad / TV browser and enter Fullscreen. This token is shown once."}
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-[11.5px] font-medium text-muted">
                {isId ? "Link Layar QR Web (/kiosk)" : "Web QR Display Link (/kiosk)"}
              </label>
              <div className="flex items-center gap-2">
                <input
                  className="hig-input font-mono text-[11.5px] flex-1"
                  value={newlyPairedDisplay.kioskUrl}
                  readOnly
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void copyText(newlyPairedDisplay.kioskUrl, "Link Kiosk")}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{isId ? "Salin" : "Copy"}</span>
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-[11.5px] font-medium text-muted">
                {isId ? "Token Display Manual" : "Manual Display Token"}
              </label>
              <div className="flex items-center gap-2">
                <input
                  className="hig-input font-mono text-[11.5px] flex-1"
                  value={newlyPairedDisplay.token}
                  readOnly
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void copyText(newlyPairedDisplay.token, "Token Display")}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{isId ? "Salin" : "Copy"}</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <form id="pair-kiosk-form" onSubmit={handleCreateDisplay} className="space-y-4">
            <p className="text-[12.5px] text-muted leading-relaxed">
              {isId
                ? "Token ini hanya bisa membaca QR presensi aktif (tanpa akses admin, karyawan, atau payroll) dan dapat dicabut kapan saja."
                : "This token is read-only for active attendance QR codes (zero admin/payroll access) and can be revoked anytime."}
            </p>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {isId ? "Nama Perangkat Display" : "Display Device Name"}
              </label>
              <input
                className="hig-input"
                value={displayLabelInput}
                onChange={(e) => setDisplayLabelInput(e.target.value)}
                placeholder={isId ? "Contoh: Tablet Lobby Utama" : "e.g. Main Lobby Tablet"}
                required
                minLength={2}
              />
            </div>
          </form>
        )}
      </Sheet>
    </div>
  );
}
