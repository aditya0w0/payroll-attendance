import { Check, Download, Loader2, X } from "lucide-react";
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
    dismissed,
    dismissNotification,
    installNow,
    relaunchNow,
  } = useUpdate();

  if (dismissed) return null;
  if (status !== "available" && status !== "downloading" && status !== "ready") {
    return null;
  }

  const pct =
    progress?.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  return (
    <div className="fixed top-4 right-5 z-[1150] w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl bg-[var(--hig-surface)] border border-[var(--hig-border)] shadow-2xl p-4 select-none">
      <div className="flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
            status === "ready"
              ? "bg-[var(--hig-green-tint)] text-[var(--hig-green)]"
              : "bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]"
          }`}
        >
          {status === "downloading" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : status === "ready" ? (
            <Check className="w-4 h-4 stroke-[2.5]" />
          ) : (
            <Download className="w-4 h-4 stroke-[2.2]" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[13.5px] font-semibold text-[var(--hig-text)] leading-snug">
              {status === "downloading"
                ? isId
                  ? `Mengunduh Pembaruan${info?.version ? ` v${info.version}` : ""}...`
                  : `Downloading Update${info?.version ? ` v${info.version}` : ""}...`
                : status === "ready"
                ? t.updates.readyTitle
                : isId
                ? `Pembaruan Tersedia${info?.version ? ` · v${info.version}` : ""}`
                : `Update Available${info?.version ? ` · v${info.version}` : ""}`}
            </div>

            {status === "available" && (
              <button
                type="button"
                onClick={dismissNotification}
                className="p-0.5 rounded-md text-[var(--hig-text-tertiary)] hover:text-[var(--hig-text)]"
                title={isId ? "Tutup" : "Dismiss"}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <p className="text-[12px] text-[var(--hig-text-secondary)] leading-relaxed mt-0.5 line-clamp-2">
            {status === "downloading"
              ? pct !== null
                ? `${pct}% · ${isId ? "Akan mulai ulang otomatis setelah selesai." : "Will restart automatically once installed."}`
                : isId
                ? "Menyiapkan pemasangan otomatis..."
                : "Preparing automatic installation..."
              : status === "ready"
              ? t.updates.readyDesc
              : info?.notes ||
                (isId
                  ? "Versi terbaru AiraPay Admin siap dipasang sekarang."
                  : "A newer version of AiraPay Admin is ready to install.")}
          </p>

          {status === "downloading" && (
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[var(--hig-pill)] overflow-hidden">
              <div
                className="h-full bg-[var(--hig-accent)] rounded-full transition-all duration-200"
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
                {isId ? "Perbarui Sekarang" : "Update Now"}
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
