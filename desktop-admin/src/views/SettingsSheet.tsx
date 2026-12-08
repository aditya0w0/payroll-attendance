import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, Copy, Loader2, LogOut } from "lucide-react";
import type { OrganizationInfo } from "@/domain/models";
import { organizationService } from "@/services";
import { DomainError } from "@/core/errors";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { useUpdate } from "@/state/UpdateContext";
import { Button } from "@/components/hig/Button";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";

export function SettingsSheet({
  open,
  onClose,
  onOpenSetupGuide,
  onOrganizationUpdated,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSetupGuide?: () => void;
  onOrganizationUpdated?: (org: OrganizationInfo) => void;
}) {
  const { user, logout } = useAuth();
  const { appearance, setAppearance, locale, setLocale, t } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [org, setOrg] = useState<OrganizationInfo | null>(null);
  const [tenantName, setTenantName] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [savingTenant, setSavingTenant] = useState(false);
  const [savedTenant, setSavedTenant] = useState(false);

  const {
    status: updateStatus,
    info: updateInfo,
    error: updateError,
    autoInstallUpdates,
    setAutoInstallUpdates,
    checkNow,
    installNow,
    relaunchNow,
  } = useUpdate();

  useEffect(() => {
    if (!open) return;
    setSavedTenant(false);
    organizationService
      .get()
      .then((info) => {
        setOrg(info);
        setTenantName(info.name);
        setLocationLabel(info.locationLabel || "");
      })
      .catch(() => {});
  }, [open]);

  const savingTenantRef = useRef(false);

  const handleRenameTenant = async () => {
    if (savingTenantRef.current) return;
    const cleanName = tenantName.trim();
    const cleanLoc = locationLabel.trim() || null;
    if (
      cleanName.length < 2 ||
      (cleanName === org?.name && cleanLoc === (org?.locationLabel || null))
    ) {
      return;
    }
    savingTenantRef.current = true;
    setSavingTenant(true);
    try {
      const updated = await organizationService.update({
        name: cleanName,
        locationLabel: cleanLoc,
      });
      setOrg(updated);
      setTenantName(updated.name);
      setLocationLabel(updated.locationLabel || "");
      setSavedTenant(true);
      onOrganizationUpdated?.(updated);
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      savingTenantRef.current = false;
      setSavingTenant(false);
    }
  };

  const handleCopyCode = async () => {
    if (!org?.joinCode) return;
    try {
      await navigator.clipboard.writeText(org.joinCode);
      showToast(
        isId ? `Kode gabung ${org.joinCode} disalin.` : `Join code ${org.joinCode} copied.`,
        "success"
      );
    } catch {
      showToast(org.joinCode, "info");
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t.settings.title}
      subtitle={user?.email}
      footer={
        <div className="w-full flex items-center justify-between">
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={async () => {
              onClose();
              await logout();
            }}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.auth.signOut}</span>
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            {t.app.close}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Business / Tenant Identity */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--hig-text-tertiary)]">
              {isId ? "Workspace Bisnis (Tenant)" : "Business Workspace"}
            </span>
            {savingTenant && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--hig-text-secondary)]">
                <Loader2 className="w-3 h-3 animate-spin" />
                {isId ? "Menyimpan..." : "Saving..."}
              </span>
            )}
            {!savingTenant && savedTenant && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--hig-green)] font-medium">
                <Check className="w-3 h-3" />
                {isId ? "Tersimpan" : "Saved"}
              </span>
            )}
          </div>
          <div className="rounded-xl border border-[var(--hig-border)] divide-y divide-[var(--hig-separator)] overflow-hidden">
            <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)]">
                  {isId ? "Nama Bisnis / Tenant" : "Business / Tenant Name"}
                </label>
                <input
                  className="hig-input"
                  value={tenantName}
                  onChange={(e) => {
                    setTenantName(e.target.value);
                    setSavedTenant(false);
                  }}
                  onBlur={() => void handleRenameTenant()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleRenameTenant();
                    }
                  }}
                  placeholder="Kopi Senja"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)]">
                  {isId ? "Lokasi / Cabang" : "Branch / Location"}
                </label>
                <input
                  className="hig-input"
                  value={locationLabel}
                  onChange={(e) => {
                    setLocationLabel(e.target.value);
                    setSavedTenant(false);
                  }}
                  onBlur={() => void handleRenameTenant()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleRenameTenant();
                    }
                  }}
                  placeholder={isId ? "Kemang" : "Downtown"}
                />
              </div>
            </div>

            {org?.joinCode && (
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium text-[var(--hig-text-secondary)]">
                    {isId ? "Kode Gabung Karyawan" : "Employee Join Code"}
                  </div>
                  <div className="text-[14px] font-bold font-mono tracking-wider text-[var(--hig-accent)]">
                    {org.joinCode}
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={() => void handleCopyCode()}>
                  <Copy className="w-3.5 h-3.5" />
                  <span>{isId ? "Salin" : "Copy"}</span>
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Appearance, Language & Guide */}
        <div className="rounded-xl border border-[var(--hig-border)] divide-y divide-[var(--hig-separator)] overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="text-[13px] font-medium">{t.settings.appearance}</span>
            <SegmentedControl
              size="sm"
              value={appearance}
              onChange={setAppearance}
              options={[
                { value: "system", label: t.settings.system },
                { value: "light", label: t.settings.light },
                { value: "dark", label: t.settings.dark },
              ]}
            />
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="text-[13px] font-medium">{t.settings.language}</span>
            <SegmentedControl
              size="sm"
              value={locale}
              onChange={setLocale}
              options={[
                { value: "en", label: t.settings.english },
                { value: "id", label: t.settings.indonesian },
              ]}
            />
          </div>
          {onOpenSetupGuide && (
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium">{t.onboarding.replayButton}</div>
                <div className="text-[11px] text-[var(--hig-text-secondary)]">
                  {t.onboarding.replayDesc}
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={onOpenSetupGuide}>
                <BookOpen className="w-3.5 h-3.5" />
                <span>{t.onboarding.replayButton}</span>
              </Button>
            </div>
          )}
        </div>

        {/* Software Update */}
        <div className="space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--hig-text-tertiary)]">
            {t.updates.sectionTitle}
          </div>
          <div className="rounded-xl border border-[var(--hig-border)] divide-y divide-[var(--hig-separator)] overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <span className="text-[13px] font-medium">{t.updates.currentVersion}</span>
              <span className="text-[12px] text-[var(--hig-text-secondary)] tabular-nums">
                v{updateInfo?.currentVersion ?? "1.0.0"}
              </span>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <span className="text-[13px] font-medium">{t.updates.autoInstall}</span>
              <ToggleSwitch
                checked={autoInstallUpdates}
                onChange={setAutoInstallUpdates}
                label={t.updates.autoInstall}
              />
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <span className="text-[12px] text-[var(--hig-text-secondary)]">
                {updateStatus === "checking"
                  ? t.updates.checking
                  : updateStatus === "downloading"
                  ? t.updates.downloading
                  : updateStatus === "ready"
                  ? t.updates.readyDesc
                  : updateStatus === "up_to_date"
                  ? t.updates.upToDate
                  : updateStatus === "error" && updateError
                  ? updateError
                  : ""}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {updateStatus === "available" && (
                  <Button size="sm" variant="primary" onClick={() => void installNow(true)}>
                    {t.updates.installNow}
                  </Button>
                )}
                {updateStatus === "ready" ? (
                  <Button size="sm" variant="primary" onClick={() => void relaunchNow()}>
                    {t.updates.restartNow}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={updateStatus === "checking" || updateStatus === "downloading"}
                    onClick={() => void checkNow(false)}
                  >
                    {t.updates.checkButton}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
