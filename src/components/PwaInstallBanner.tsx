"use client";

import { useEffect, useState } from "react";
import { Download, Smartphone, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "airapay_pwa_install_dismissed";

export function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as { standalone?: boolean }).standalone);
    if (isStandalone) return;
    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {}

    const ua = navigator.userAgent || "";
    const ios = /iPhone|iPad|iPod/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
    if (ios) {
      setIsIosSafari(true);
      setVisible(true);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
  };

  const installNow = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setVisible(false);
    }
    setDeferredPrompt(null);
  };

  return (
    <div className="apple-card p-3 bg-blue-500/10 border border-blue-500/25 flex items-start justify-between gap-2.5 text-xs">
      <div className="flex items-start gap-2.5 min-w-0">
        <div className="w-7 h-7 rounded-lg bg-[#0071e3] text-white flex items-center justify-center shrink-0 mt-0.5">
          <Smartphone className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-[11.5px] text-neutral-900 dark:text-neutral-100">
            Pasang AiraPay di Layar Utama
          </div>
          <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-snug mt-0.5">
            {deferredPrompt
              ? "Akses absensi lebih cepat seperti aplikasi native tanpa buka browser."
              : isIosSafari
              ? "Ketuk tombol Bagikan (Share) di Safari lalu pilih Tambah ke Layar Utama."
              : "Tambahkan ke layar utama untuk akses presensi 1 ketuk."}
          </p>
          {deferredPrompt && (
            <button
              type="button"
              onClick={installNow}
              className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0071e3] text-white text-[11px] font-semibold"
            >
              <Download className="w-3 h-3" />
              <span>Pasang Sekarang</span>
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Tutup"
        className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-1 shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
