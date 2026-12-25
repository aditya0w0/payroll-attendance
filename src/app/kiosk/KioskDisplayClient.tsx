"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";

const STORAGE_TOKEN_KEY = "airapay_kiosk_display_token_v1";

interface KioskQrResponse {
  token: string;
  issuedAt: string;
  expiresAt: string;
  secondsRemaining: number;
  serverTime: string;
  displayLabel: string;
  workspaceLabel: string;
  timezone: string;
}

export function KioskDisplayClient() {
  const searchParams = useSearchParams();
  const [displayToken, setDisplayToken] = useState<string>("");
  const [tokenInput, setTokenInput] = useState<string>("");
  const [challenge, setChallenge] = useState<KioskQrResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [secondsLeft, setSecondsLeft] = useState<number>(15);
  const [totalTtl, setTotalTtl] = useState<number>(15);
  const [clockText, setClockText] = useState<string>("--:--:--");
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [revoked, setRevoked] = useState<boolean>(false);

  const clockOffsetMsRef = useRef<number>(0);
  const fetchInFlightRef = useRef<boolean>(false);
  const challengeRef = useRef<KioskQrResponse | null>(null);
  challengeRef.current = challenge;
  const errorRef = useRef<string | null>(null);
  errorRef.current = error;
  const lastPollAtRef = useRef<number>(0);

  // Hydrate token from URL (?token=...) or localStorage; strip query param from address bar
  useEffect(() => {
    const fromQuery = searchParams?.get("token")?.trim();
    if (fromQuery) {
      try {
        localStorage.setItem(STORAGE_TOKEN_KEY, fromQuery);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("token");
        window.history.replaceState({}, "", cleanUrl.toString());
      } catch {
        // Ignore storage/history restrictions
      }
      setDisplayToken(fromQuery);
      return;
    }
    try {
      const saved = localStorage.getItem(STORAGE_TOKEN_KEY)?.trim();
      if (saved) setDisplayToken(saved);
    } catch {
      // Ignore storage errors
    }
  }, [searchParams]);

  // Keep tablet / monitor screen awake using Screen Wake Lock API when supported
  useEffect(() => {
    if (!displayToken || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    const acquire = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        if (wl) lock = await wl.request("screen");
      } catch {
        // Non-fatal if browser blocks wake lock without gesture
      }
    };
    void acquire();
    const onVis = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, [displayToken]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Render crisp high-resolution QR locally whenever challenge.token changes
  useEffect(() => {
    const token = challenge?.token;
    if (!token) return;
    let cancelled = false;
    QRCode.toDataURL(token, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 960,
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [challenge?.token]);

  const fetchActiveQr = useCallback(async () => {
    if (!displayToken || fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    try {
      const res = await fetch("/api/kiosk/qr", {
        method: "GET",
        cache: "no-store",
        headers: {
          "x-kiosk-token": displayToken,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          setRevoked(true);
        }
        setError(data?.error || `HTTP ${res.status}`);
        return;
      }
      setRevoked(false);
      setError(null);
      const next = data as KioskQrResponse;
      setChallenge((prev) =>
        prev?.token === next.token && prev?.expiresAt === next.expiresAt ? prev : next
      );
      const serverAnchor = next.serverTime || next.issuedAt;
      const serverNowMs = serverAnchor ? new Date(serverAnchor).getTime() : Date.now();
      if (Number.isFinite(serverNowMs)) {
        clockOffsetMsRef.current = serverNowMs - Date.now();
      }
      const issued = new Date(next.issuedAt).getTime();
      const expires = new Date(next.expiresAt).getTime();
      const ttl = Math.max(5, Math.round((expires - issued) / 1000));
      const remaining = Math.max(
        0,
        Math.ceil((expires - (Date.now() + clockOffsetMsRef.current)) / 1000)
      );
      setTotalTtl(ttl);
      setSecondsLeft(remaining);
    } catch {
      setError("Koneksi terputus — menyambungkan ulang...");
    } finally {
      fetchInFlightRef.current = false;
    }
  }, [displayToken]);

  useEffect(() => {
    if (!displayToken) return;
    void fetchActiveQr();
  }, [displayToken, fetchActiveQr]);

  const orgTimezone = challenge?.timezone || "Asia/Jakarta";
  const tzLabel =
    orgTimezone === "Asia/Jakarta"
      ? "WIB"
      : orgTimezone === "Asia/Makassar"
      ? "WITA"
      : orgTimezone === "Asia/Jayapura"
      ? "WIT"
      : orgTimezone;

  useEffect(() => {
    if (!displayToken) return;
    const updateClock = () => {
      const synced = new Date(Date.now() + clockOffsetMsRef.current);
      try {
        setClockText(
          synced.toLocaleTimeString("en-GB", {
            timeZone: orgTimezone,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
        );
      } catch {
        setClockText(
          synced.toLocaleTimeString("en-GB", {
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

    const interval = window.setInterval(() => {
      updateClock();
      const nowMs = Date.now();
      const active = challengeRef.current;
      if (!active) {
        if (!fetchInFlightRef.current && !document.hidden && nowMs - lastPollAtRef.current >= 5000) {
          lastPollAtRef.current = nowMs;
          void fetchActiveQr();
        }
        return;
      }
      const remaining = Math.max(
        0,
        Math.ceil((new Date(active.expiresAt).getTime() - (nowMs + clockOffsetMsRef.current)) / 1000)
      );
      setSecondsLeft(remaining);

      if (!fetchInFlightRef.current && !document.hidden) {
        const minGap = errorRef.current ? 5000 : remaining === 0 ? 1000 : 3000;
        if (nowMs - lastPollAtRef.current >= minGap) {
          lastPollAtRef.current = nowMs;
          void fetchActiveQr();
        }
      }
    }, 1000);

    const onOnline = () => {
      lastPollAtRef.current = Date.now();
      void fetchActiveQr();
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
    };
  }, [displayToken, fetchActiveQr, orgTimezone]);

  const handlePairSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let cleaned = tokenInput.trim();
    if (!cleaned) return;
    // Allow pasting full kiosk URL or JSON pairing payload
    if (cleaned.startsWith("{")) {
      try {
        const parsed = JSON.parse(cleaned);
        if (typeof parsed.token === "string") cleaned = parsed.token.trim();
      } catch {
        // Use raw input
      }
    } else if (cleaned.includes("token=")) {
      try {
        const u = new URL(cleaned);
        const q = u.searchParams.get("token");
        if (q) cleaned = q.trim();
      } catch {
        // Use raw input
      }
    }
    try {
      localStorage.setItem(STORAGE_TOKEN_KEY, cleaned);
    } catch {
      // Ignore
    }
    setRevoked(false);
    setError(null);
    setDisplayToken(cleaned);
  };

  const handleDisconnect = () => {
    try {
      localStorage.removeItem(STORAGE_TOKEN_KEY);
    } catch {
      // Ignore
    }
    setDisplayToken("");
    setChallenge(null);
    setQrDataUrl("");
    setError(null);
    setRevoked(false);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  // Pairing Screen (no token saved yet)
  if (!displayToken) {
    return (
      <div className="min-h-screen bg-[#0a0a0c] text-white flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl bg-[#16161a] border border-white/10 p-7 space-y-6 shadow-2xl">
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#0071e3] mx-auto flex items-center justify-center font-bold text-lg shadow-lg">
              QR
            </div>
            <h1 className="text-2xl font-bold tracking-tight">AiraPay QR Kiosk</h1>
            <p className="text-sm text-white/65 leading-relaxed">
              Layar tampilan QR khusus tablet, monitor, atau TV kantor. Tempel Token Display atau link dari menu{" "}
              <strong className="text-white">Terminal QR</strong> di AiraPay Admin.
            </p>
          </div>

          <form onSubmit={handlePairSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-white/75 mb-1.5">
                Token Display Kiosk
              </label>
              <input
                className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-3 text-sm font-mono text-white placeholder:text-white/35 focus:outline-none focus:border-[#0071e3]"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="ksk_..."
                required
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-[#0071e3] hover:bg-[#0062c4] text-white font-semibold py-3 text-sm transition-colors"
            >
              Hubungkan Layar QR
            </button>
          </form>
        </div>
      </div>
    );
  }

  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringRatio = Math.max(0, Math.min(1, secondsLeft / Math.max(1, totalTtl)));
  const ringOffset = ringCircumference * (1 - ringRatio);

  return (
    <div className="min-h-screen w-screen bg-[#0a0a0c] text-white flex flex-col items-center justify-center p-4 sm:p-8 select-none overflow-hidden">
      {/* Subtle Top-Right Controls */}
      <div className="fixed top-4 right-4 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white/85 backdrop-blur transition-colors"
        >
          {isFullscreen ? "Keluar Layar Penuh" : "Layar Penuh"}
        </button>
        <button
          type="button"
          onClick={handleDisconnect}
          className="px-3.5 py-2 rounded-full bg-white/5 hover:bg-red-500/30 text-xs font-medium text-white/60 hover:text-white transition-colors"
        >
          Putus
        </button>
      </div>

      {/* Giant Tablet / Landscape-Adaptive Live QR Layout */}
      <div className="w-full max-w-6xl flex flex-col lg:flex-row items-center justify-center gap-6 lg:gap-12">
        {/* Giant High-Contrast QR Card */}
        <div
          className="relative flex items-center justify-center p-5 sm:p-7 rounded-[28px] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.65)] shrink-0"
          style={{
            width: "min(76vh, 84vw, 680px)",
            height: "min(76vh, 84vw, 680px)",
          }}
        >
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt="Live AiraPay Attendance QR"
              className="w-full h-full object-contain rounded-xl"
              draggable={false}
            />
          ) : (
            <div className="text-sm font-semibold text-neutral-500">Menyiapkan QR...</div>
          )}

          {(error || (challenge && secondsLeft === 0)) && (
            <div className="absolute inset-0 rounded-[28px] bg-black/82 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="text-lg font-bold text-white">
                {revoked
                  ? "Display QR Dicabut"
                  : error
                  ? "Menyambungkan Ulang..."
                  : "Memperbarui Kode QR..."}
              </span>
              <span className="text-sm text-white/75 max-w-sm">
                {error || "Kode QR baru sedang dibuat."}
              </span>
              {revoked && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="mt-2 px-4 py-2 rounded-xl bg-[#0071e3] text-sm font-semibold text-white"
                >
                  Masukkan Token Baru
                </button>
              )}
            </div>
          )}
        </div>

        {/* Side / Bottom Live Info Panel */}
        <div className="flex flex-col items-center lg:items-start text-center lg:text-left gap-5 max-w-sm">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0071e3]/20 border border-[#0071e3]/40 text-[#5ac8fa] text-sm font-semibold">
            <span className="w-2 h-2 rounded-full bg-[#30d158] animate-pulse" />
            <span>{challenge?.workspaceLabel || "AiraPay QR Kiosk"}</span>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              Pindai untuk Presensi
            </h1>
            <p className="text-sm sm:text-base text-white/65">
              Buka aplikasi <strong className="text-white">AiraPay Employee</strong> lalu arahkan kamera ke kode QR ini.
            </p>
          </div>

          {/* Countdown Ring + Live Clock */}
          <div className="w-full rounded-2xl bg-white/5 border border-white/10 p-5 flex items-center justify-between gap-6">
            <div className="flex items-center gap-3.5">
              <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90 shrink-0">
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="5"
                />
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  stroke={secondsLeft <= 4 ? "#ff9f0a" : "#0a84ff"}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  style={{ transition: "stroke-dashoffset 0.35s linear" }}
                />
              </svg>
              <div>
                <div className="text-xs text-white/55">Ganti otomatis</div>
                <div className="text-2xl font-bold tabular-nums text-white">{secondsLeft}s</div>
              </div>
            </div>

            <div className="h-10 w-px bg-white/10" />

            <div className="text-right">
              <div className="text-xs text-white/55">Waktu server</div>
              <div className="text-2xl font-bold tabular-nums text-white">
                {clockText} <span className="text-sm font-semibold text-white/60">{tzLabel}</span>
              </div>
            </div>
          </div>

          {challenge?.displayLabel && (
            <div className="text-xs text-white/45">
              Terminal: {challenge.displayLabel} · Single-use QR 15 detik
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
