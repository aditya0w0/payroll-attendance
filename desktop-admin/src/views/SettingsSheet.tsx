import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, Copy, KeyRound, Loader2, Lock, LogOut } from "lucide-react";
import type { AdminAccessInfo, OrganizationInfo } from "@/domain/models";
import { authService, organizationService, partnerLicenseService } from "@/services";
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
  access,
  onAccessChanged,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSetupGuide?: () => void;
  onOrganizationUpdated?: (org: OrganizationInfo) => void;
  access?: AdminAccessInfo | null;
  onAccessChanged?: () => void;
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
  const [newPassword, setNewPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [licenseUpgradeKey, setLicenseUpgradeKey] = useState("");
  const [activatingUpgrade, setActivatingUpgrade] = useState(false);

  const {
    status: updateStatus,
    info: updateInfo,
    error: updateError,
    channel: updateChannel,
    setChannel: setUpdateChannel,
    autoInstallUpdates,
    setAutoInstallUpdates,
    checkNow,
    installNow,
    openManualDownload,
    relaunchNow,
  } = useUpdate();

  useEffect(() => {
    if (!open) return;
    setSavedTenant(false);
    setNewPassword("");
    setLicenseUpgradeKey("");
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

  const canManageWorkspace = Boolean(
    !access || access.isOwner || access.permissions?.includes("OFFICE_MANAGE")
  );

  const handleRenameTenant = async () => {
    if (!canManageWorkspace || savingTenantRef.current) return;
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

  const handleSetPassword = async () => {
    const clean = newPassword.trim();
    if (clean.length < 8) {
      showToast(
        isId ? "Password minimal 8 karakter." : "Password must be at least 8 characters.",
        "error"
      );
      return;
    }
    setSavingPassword(true);
    try {
      await authService.setPassword(clean);
      setNewPassword("");
      showToast(
        isId
          ? "Password Kiosk & Admin berhasil disimpan."
          : "Kiosk & Admin password saved.",
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleActivateUpgradeKey = async () => {
    const clean = licenseUpgradeKey.trim().toUpperCase();
    if (clean.length < 8) {
      showToast(
        isId ? "Masukkan kode lisensi yang valid." : "Enter a valid license key.",
        "error"
      );
      return;
    }
    setActivatingUpgrade(true);
    try {
      await partnerLicenseService.activate(clean);
      setLicenseUpgradeKey("");
      showToast(
        isId
          ? "Lisensi handover / reseller berhasil diaktifkan."
          : "Handover / reseller license activated.",
        "success"
      );
      onAccessChanged?.();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setActivatingUpgrade(false);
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
            <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
              {isId ? "Workspace Bisnis (Tenant)" : "Business Workspace"}
            </span>
            {savingTenant && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                <Loader2 className="w-3 h-3 animate-spin" />
                {isId ? "Menyimpan..." : "Saving..."}
              </span>
            )}
            {!savingTenant && savedTenant && (
              <span className="inline-flex items-center gap-1 text-[11px] text-success font-medium">
                <Check className="w-3 h-3" />
                {isId ? "Tersimpan" : "Saved"}
              </span>
            )}
          </div>
          <div className="rounded-xl border border-line divide-y divide-separator overflow-hidden">
            <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="settings-tenant-name" className="block text-[12px] font-medium text-muted">
                  {isId ? "Nama Bisnis / Tenant" : "Business / Tenant Name"}
                </label>
                <input
                  id="settings-tenant-name"
                  className="hig-input"
                  value={tenantName}
                  disabled={!canManageWorkspace}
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
                  placeholder={isId ? "Nama bisnis Anda" : "Your business name"}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="settings-location-label" className="block text-[12px] font-medium text-muted">
                  {isId ? "Lokasi / Cabang" : "Branch / Location"}
                </label>
                <input
                  id="settings-location-label"
                  className="hig-input"
                  value={locationLabel}
                  disabled={!canManageWorkspace}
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
                  placeholder={isId ? "Nama cabang atau area" : "Branch or area"}
                />
              </div>
            </div>

            {org?.joinCode && (
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium text-muted">
                    {isId ? "Kode Gabung Karyawan" : "Employee Join Code"}
                  </div>
                  <div className="text-[14px] font-bold font-mono tracking-wider text-accent">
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

        {/* Account Security & Handover / License Upgrade */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
            {isId ? "Keamanan Kiosk & Lisensi" : "Kiosk Security & License"}
          </div>
          <div className="rounded-xl border border-line divide-y divide-separator overflow-hidden">
            <div className="px-4 py-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                <Lock className="w-3.5 h-3.5" />
                <span>{isId ? "Password Kiosk & Admin" : "Kiosk & Admin Password"}</span>
              </div>
              <p className="text-[11px] text-muted">
                {isId
                  ? "Atur password agar akun Google tetap dapat login langsung atau membuka kunci Kiosk."
                  : "Set a password so Google-only accounts can sign in directly or unpair Kiosk displays."}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  className="hig-input flex-1"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSetPassword();
                    }
                  }}
                  placeholder={isId ? "Password baru (min. 8 karakter)" : "New password (min. 8 chars)"}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={savingPassword}
                  disabled={newPassword.trim().length < 8}
                  onClick={() => void handleSetPassword()}
                >
                  {isId ? "Simpan" : "Save"}
                </Button>
              </div>
            </div>

            {access?.isOwner && !access?.isPlatformOwner && (
              <div className="px-4 py-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{isId ? "Aktifkan Key Handover / Reseller" : "Activate Handover / Reseller Key"}</span>
                </div>
                <p className="text-[11px] text-muted">
                  {isId
                    ? "Punya kode Master Owner (AIRA-...) atau Reseller (PART-...)? Masukkan di sini untuk meng-upgrade workspace."
                    : "Have a Master Owner (AIRA-...) or Reseller (PART-...) key? Enter it here to upgrade this workspace."}
                </p>
                <div className="flex items-center gap-2">
                  <input
                    className="hig-input flex-1 font-mono uppercase"
                    value={licenseUpgradeKey}
                    onChange={(e) => setLicenseUpgradeKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleActivateUpgradeKey();
                      }
                    }}
                    placeholder="AIRA-XXXX-XXXX-XXXX"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    loading={activatingUpgrade}
                    disabled={licenseUpgradeKey.trim().length < 8}
                    onClick={() => void handleActivateUpgradeKey()}
                  >
                    {isId ? "Aktifkan" : "Activate"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Appearance, Language & Guide */}
        <div className="rounded-xl border border-line divide-y divide-separator overflow-hidden">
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
                <div className="text-[11px] text-muted">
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
          <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
            {t.updates.sectionTitle}
          </div>
          <div className="rounded-xl border border-line divide-y divide-separator overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <span className="text-[13px] font-medium">{t.updates.currentVersion}</span>
              <span className="text-[12px] text-muted tabular-nums">
                {updateInfo?.currentVersion
                  ? `v${updateInfo.currentVersion}`
                  : isId
                  ? "Memuat..."
                  : "Loading..."}
              </span>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium">
                  {isId ? "Saluran Pembaruan" : "Release Channel"}
                </div>
                <div className="text-[11px] text-muted">
                  {updateChannel === "beta"
                    ? isId
                      ? "Rilis uji coba"
                      : "Pre-release builds"
                    : isId
                    ? "Rilis stabil"
                    : "Stable builds"}
                </div>
              </div>
              <SegmentedControl
                size="sm"
                value={updateChannel}
                onChange={setUpdateChannel}
                options={[
                  { value: "stable", label: isId ? "Stabil" : "Stable" },
                  { value: "beta", label: "Beta" },
                ]}
              />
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
              <span className="text-[12px] text-muted">
                {updateStatus === "checking"
                  ? t.updates.checking
                  : updateStatus === "downloading"
                  ? t.updates.downloading
                  : updateStatus === "ready"
                  ? t.updates.readyDesc
                  : updateStatus === "available" && updateInfo?.version
                  ? isId
                    ? `Tersedia v${updateInfo.version} (${updateChannel === "beta" ? "Beta" : "Stable"})`
                    : `v${updateInfo.version} available (${updateChannel === "beta" ? "Beta" : "Stable"})`
                  : updateStatus === "up_to_date"
                  ? t.updates.upToDate
                  : updateStatus === "error" && updateError
                  ? updateError
                  : ""}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {updateStatus === "available" && (
                  <Button size="sm" variant="primary" onClick={() => void installNow(true)}>
                    {updateInfo?.canAutoInstall === false
                      ? isId
                        ? "Unduh Installer"
                        : "Download"
                      : t.updates.installNow}
                  </Button>
                )}
                {updateStatus === "error" && updateInfo?.releaseUrl && (
                  <Button size="sm" variant="primary" onClick={() => void openManualDownload()}>
                    {isId ? "Unduh Installer" : "Download"}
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
