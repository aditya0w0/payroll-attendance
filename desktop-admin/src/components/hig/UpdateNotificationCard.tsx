import { AlertTriangle, Check, Download, ExternalLink, Loader2, X } from "lucide-react";
import { usePreferences } from "@/state/PreferencesContext";
import { useUpdate } from "@/state/UpdateContext";
import { Button } from "@/components/hig/Button";

export function UpdateNotificationCard() {
  const { locale, t } = usePreferences();
  const isId = locale === "id";
  const {
    status,
    info,
    progress,
    error,
    channel,
    dismissed,
    dismissNotification,
    installNow,
    openManualDownload,
    relaunchNow,
  } = useUpdate();

  if (dismissed) return null;
  if (
    status !== "available" &&
    status !== "downloading" &&
    status !== "ready" &&
    status !== "error"
  ) {
    return null;
  }

  const pct =
    progress?.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  const isManualOnly = info?.canAutoInstall === false;
  const channelBadge = channel === "beta" ? "Beta" : isId ? "Stabil" : "Stable";

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 right-5 z-[1150] w-[372px] max-w-[calc(100vw-2rem)] rounded-2xl bg-surface border border-line shadow-2xl p-4 select-none"
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
            status === "ready"
              ? "bg-success-tint text-success"
              : status === "error"
              ? "bg-danger-tint text-danger"
              : "bg-accent-tint text-accent"
          }`}
        >
          {status === "downloading" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : status === "ready" ? (
            <Check className="w-4 h-4 stroke-[2.5]" />
          ) : status === "error" ? (
            <AlertTriangle className="w-4 h-4 stroke-[2.2]" />
          ) : (
            <Download className="w-4 h-4 stroke-[2.2]" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[13.5px] font-semibold text-ink leading-snug">
              {status === "downloading"
                ? isId
                  ? `Mengunduh Pembaruan${info?.version ? ` v${info.version}` : ""}...`
                  : `Downloading Update${info?.version ? ` v${info.version}` : ""}...`
                : status === "ready"
                ? t.updates.readyTitle
                : status === "error"
                ? isId
                  ? "Gagal Memasang Pembaruan"
                  : "Update Installation Failed"
                : isId
                ? `Pembaruan ${channelBadge}${info?.version ? ` · v${info.version}` : ""}`
                : `${channelBadge} Update${info?.version ? ` · v${info.version}` : ""}`}
            </div>

            {(status === "available" || status === "error") && (
              <button
                type="button"
                onClick={dismissNotification}
                className="w-8 h-8 -mr-1.5 -mt-1.5 rounded-lg text-subtle hover:text-ink hover:bg-pill flex items-center justify-center shrink-0 transition-colors"
                aria-label={isId ? "Tutup notifikasi pembaruan" : "Dismiss update notification"}
                title={isId ? "Tutup" : "Dismiss"}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <p className="text-[12px] text-muted leading-relaxed mt-0.5 line-clamp-3">
            {status === "downloading"
              ? pct !== null
                ? `${pct}% · ${isId ? "Akan mulai ulang otomatis setelah selesai." : "Will restart automatically once installed."}`
                : isId
                ? "Menyiapkan pemasangan otomatis..."
                : "Preparing automatic installation..."
              : status === "ready"
              ? t.updates.readyDesc
              : status === "error"
              ? error ||
                (isId
                  ? "Terjadi kendala saat memasang OTA. Anda dapat mengunduh installer langsung."
                  : "OTA install encountered an issue. You can download the installer directly.")
              : info?.notes ||
                (isId
                  ? "Versi terbaru AiraPay Admin siap dipasang sekarang."
                  : "A newer version of AiraPay Admin is ready to install.")}
          </p>

          {status === "downloading" && (
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-pill overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-200"
                style={{ width: `${pct ?? 35}%` }}
              />
            </div>
          )}

          {status === "available" && (
            <div className="mt-3 flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => void installNow(true)}
              >
                {isManualOnly && <ExternalLink className="w-3.5 h-3.5" />}
                <span>
                  {isManualOnly
                    ? isId
                      ? "Unduh Installer"
                      : "Download Installer"
                    : isId
                    ? "Perbarui Sekarang"
                    : "Update Now"}
                </span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={dismissNotification}
              >
                {isId ? "Nanti" : "Later"}
              </Button>
            </div>
          )}

          {status === "error" && (
            <div className="mt-3 flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => void openManualDownload()}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{isId ? "Unduh Installer" : "Download Installer"}</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={dismissNotification}
              >
                {isId ? "Tutup" : "Close"}
              </Button>
            </div>
          )}

          {status === "ready" && (
            <div className="mt-3 flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => void relaunchNow()}
              >
                {t.updates.restartNow}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
