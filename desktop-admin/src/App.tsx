import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { AuthProvider, useAuth } from "@/state/AuthContext";
import { PreferencesProvider, usePreferences } from "@/state/PreferencesContext";
import { ToastProvider, useToast } from "@/state/ToastContext";
import { UpdateProvider } from "@/state/UpdateContext";
import { AppShell, useNavEntries, type NavSectionId } from "@/components/layout/AppShell";
import { CommandPalette, type CommandItem } from "@/components/hig/CommandPalette";
import { UpdateNotificationCard } from "@/components/hig/UpdateNotificationCard";
import { LoginView } from "@/views/LoginView";
import { SettingsSheet } from "@/views/SettingsSheet";
import { DashboardView } from "@/views/DashboardView";
import {
  isAttendancePendingApproval,
  type AdminAccessInfo,
} from "@/domain/models";

const OnboardingWizardView = lazy(() =>
  import("@/views/OnboardingWizardView").then((m) => ({ default: m.OnboardingWizardView }))
);
const QrTerminalView = lazy(() =>
  import("@/views/QrTerminalView").then((m) => ({ default: m.QrTerminalView }))
);
const AttendanceView = lazy(() =>
  import("@/views/AttendanceView").then((m) => ({ default: m.AttendanceView }))
);
const EmployeesView = lazy(() =>
  import("@/views/EmployeesView").then((m) => ({ default: m.EmployeesView }))
);
const ShiftsPoliciesView = lazy(() =>
  import("@/views/ShiftsPoliciesView").then((m) => ({ default: m.ShiftsPoliciesView }))
);
const PayrollView = lazy(() =>
  import("@/views/PayrollView").then((m) => ({ default: m.PayrollView }))
);
const DevicesView = lazy(() =>
  import("@/views/DevicesView").then((m) => ({ default: m.DevicesView }))
);
const OfficeSettingsView = lazy(() =>
  import("@/views/OfficeSettingsView").then((m) => ({ default: m.OfficeSettingsView }))
);
const BranchesView = lazy(() =>
  import("@/views/BranchesView").then((m) => ({ default: m.BranchesView }))
);
const AdminsView = lazy(() =>
  import("@/views/AdminsView").then((m) => ({ default: m.AdminsView }))
);
const LicenseKeysView = lazy(() =>
  import("@/views/LicenseKeysView").then((m) => ({ default: m.LicenseKeysView }))
);
const FranchiseView = lazy(() =>
  import("@/views/FranchiseView").then((m) => ({ default: m.FranchiseView }))
);

function ViewFallback() {
  return (
    <div className="py-16 flex items-center justify-center">
      <div
        aria-hidden="true"
        className="w-5 h-5 rounded-full border-2 border-line border-t-accent animate-spin"
      />
    </div>
  );
}
import {
  accessService,
  attendanceService,
  deviceService,
  officeConfigService,
  organizationService,
} from "@/services";
import { formatTenantDisplay } from "@/services/organizationService";
import { formatShortcut } from "@/core/platform";

function WorkspaceRouter() {
  const { booting, user } = useAuth();
  const { t, locale } = usePreferences();
  const { showToast } = useToast();

  const [activeSection, setActiveSection] = useState<NavSectionId>("overview");
  const [visitedSections, setVisitedSections] = useState<Set<NavSectionId>>(
    () => new Set(["overview"])
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [badgeRefresh, setBadgeRefresh] = useState(0);
  const [sectionRefresh, setSectionRefresh] = useState<Partial<Record<NavSectionId, number>>>({});
  const [showGuide, setShowGuide] = useState(false);
  const [officeSubtitle, setOfficeSubtitle] = useState<string | undefined>(undefined);
  const [navBadges, setNavBadges] = useState<Partial<Record<NavSectionId, number>>>({});
  const [adminAccess, setAdminAccess] = useState<AdminAccessInfo | null>(null);
  const entries = useNavEntries(adminAccess);
  const activeSectionRef = useRef<NavSectionId>(activeSection);
  activeSectionRef.current = activeSection;

  const triggerActiveRefresh = () => {
    const currentSec = activeSectionRef.current;
    setBadgeRefresh((s) => s + 1);
    setSectionRefresh((prev) => ({ ...prev, [currentSec]: (prev[currentSec] ?? 0) + 1 }));
  };

  useEffect(() => {
    if (!user) {
      setOfficeSubtitle(undefined);
      setNavBadges({});
      setAdminAccess(null);
      setActiveSection("overview");
      setVisitedSections(new Set(["overview"]));
      setShowGuide(false);
      return;
    }
    if (showGuide) return;
    let active = true;
    Promise.all([
      accessService.get().catch(() => null),
      organizationService.get().catch(() => null),
      officeConfigService.get().catch(() => null),
      attendanceService.list({}).catch(() => []),
      deviceService.list().catch(() => null),
    ]).then(([accessRes, orgInfo, cfg, records, devRes]) => {
      if (!active) return;
      if (accessRes?.access) {
        setAdminAccess(accessRes.access);
      }
      if (orgInfo?.name) {
        setOfficeSubtitle(formatTenantDisplay(orgInfo.name, orgInfo.locationLabel));
      } else if (cfg?.officeName) {
        setOfficeSubtitle(cfg.officeName);
      }
      const orgTz = orgInfo?.timezone || "Asia/Jakarta";
      const todayInOrgTz = new Intl.DateTimeFormat("en-CA", {
        timeZone: orgTz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const pendingAttendance = records.filter((r) =>
        isAttendancePendingApproval(r, todayInOrgTz)
      ).length;
      const pendingDevices =
        devRes?.unlockRequests.filter((r) => r.status === "PENDING").length ?? 0;
      setNavBadges({
        attendance: pendingAttendance,
        devices: pendingDevices,
      });
    });
    return () => {
      active = false;
    };
  }, [user, showGuide, badgeRefresh]);

  const canManageOffice = Boolean(
    adminAccess?.isOwner ||
      (adminAccess?.permissions?.includes("OFFICE_MANAGE") && adminAccess?.branchIds === null)
  );

  // Background 15-minute Auto-Sync Dynamic Public IP daemon (only for roles with OFFICE_MANAGE)
  useEffect(() => {
    if (!user || showGuide || !canManageOffice) return;
    let active = true;

    const syncDynamicIpIfNeeded = async () => {
      try {
        const cfg = await officeConfigService.get({ skipCache: true });
        if (!active || !cfg.autoSyncIp) return;
        const currentIp = (await officeConfigService.detectMyIp()).trim().toLowerCase();
        if (!active || !currentIp) return;
        const existingIps = (cfg.officePublicIp || "")
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (!existingIps.includes(currentIp)) {
          // Re-read latest config live from server (bypassing 4s read cache) so concurrent edits
          // from this or another Admin workstation are never overwritten by stale values.
          const latestCfg = await officeConfigService.get({ skipCache: true });
          if (!active || !latestCfg.autoSyncIp) return;
          const latestIps = (latestCfg.officePublicIp || "")
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          if (latestIps.includes(currentIp)) return;

          const isCurrentIpv6 = currentIp.includes(":");
          const sameFamilyIdx = latestIps.findIndex((ip) => ip.includes(":") === isCurrentIpv6);
          const nextIpList =
            latestIps.length === 0
              ? currentIp
              : sameFamilyIdx >= 0
              ? latestIps.map((ip, idx) => (idx === sameFamilyIdx ? currentIp : ip)).join(", ")
              : [...latestIps, currentIp].join(", ");
          await officeConfigService.save({
            officeName: latestCfg.officeName,
            latitude: latestCfg.latitude,
            longitude: latestCfg.longitude,
            radiusMeters: latestCfg.radiusMeters,
            officePublicIp: nextIpList,
            officeWifiBssids: latestCfg.officeWifiBssids ?? null,
            allowBssidFallback: latestCfg.allowBssidFallback ?? true,
            autoSyncIp: true,
            enforceWifiIp: latestCfg.enforceWifiIp,
            enforceGeofence: latestCfg.enforceGeofence,
            maxGpsAccuracy: latestCfg.maxGpsAccuracy,
          });
          if (!active) return;
          showToast(
            locale === "id" ? "IP Publik Toko Diperbarui" : "Store Public IP Auto-Synced",
            "info",
            currentIp
          );
        }
      } catch {
        // Silent background check; ignore transient offline errors
      }
    };

    const bootTimer = window.setTimeout(() => {
      void syncDynamicIpIfNeeded();
    }, 12_000);
    const interval = window.setInterval(() => {
      if (!document.hidden) void syncDynamicIpIfNeeded();
    }, 15 * 60 * 1000);

    return () => {
      active = false;
      window.clearTimeout(bootTimer);
      window.clearInterval(interval);
    };
  }, [user, showGuide, canManageOffice, locale, showToast]);

  useEffect(() => {
    if (!user || user.role !== "OWNER") {
      setShowGuide(false);
      return;
    }
    const key = `airapay_onboarding_done:${user.id}`;
    if (localStorage.getItem(key) !== "true") {
      setShowGuide(true);
    }
  }, [user]);

  const completeGuide = (tenantDisplay?: string) => {
    if (user) {
      localStorage.setItem(`airapay_onboarding_done:${user.id}`, "true");
    }
    if (tenantDisplay) {
      setOfficeSubtitle(tenantDisplay);
    }
    setShowGuide(false);
    triggerActiveRefresh();
    const label = tenantDisplay || officeSubtitle || "Zulkan";
    showToast(
      locale === "id" ? "Selamat Datang di Owner Console" : "Welcome to Owner Console",
      "success",
      locale === "id"
        ? `${label} aktif & siap beroperasi.`
        : `${label} is active and ready to operate.`
    );
  };

  const selectSection = (id: NavSectionId) => {
    setActiveSection(id);
    setVisitedSections((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        triggerActiveRefresh();
        return;
      }
      if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      const num = parseInt(e.key, 10);
      if (num >= 1 && num <= 9 && entries[num - 1]) {
        e.preventDefault();
        selectSection(entries[num - 1].id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [entries]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const navCmds: CommandItem[] = entries.map((entry) => ({
      id: `nav-${entry.id}`,
      label: entry.label,
      group: t.nav.groups[entry.group],
      shortcut: entry.shortcut,
      icon: entry.icon,
      onSelect: () => selectSection(entry.id),
    }));
    return [
      ...navCmds,
      {
        id: "open-settings",
        label: t.nav.preferences,
        group: t.nav.groups.security,
        shortcut: formatShortcut(","),
        icon: <Settings className="w-4 h-4 stroke-[1.75]" />,
        onSelect: () => setSettingsOpen(true),
      },
    ];
  }, [entries, t]);

  if (booting) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="h-screen w-screen flex flex-col items-center justify-center gap-2.5 bg-canvas text-[13px] text-muted"
      >
        <div
          aria-hidden="true"
          className="w-5 h-5 rounded-full border-2 border-line border-t-accent animate-spin"
        />
        <span>{locale === "id" ? "Memuat sesi Zulkan Admin..." : "Loading Zulkan Admin session..."}</span>
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  if (showGuide) {
    return (
      <Suspense fallback={<ViewFallback />}>
        <OnboardingWizardView onComplete={completeGuide} />
      </Suspense>
    );
  }

  return (
    <>
      <AppShell
        activeSection={activeSection}
        onSelectSection={selectSection}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
        onRefresh={triggerActiveRefresh}
        badges={navBadges}
        officeSubtitle={officeSubtitle}
        access={adminAccess}
      >
        <Suspense fallback={<ViewFallback />}>
          {visitedSections.has("overview") && (
            <div className={activeSection === "overview" ? "block" : "hidden"}>
              <DashboardView
                refreshSignal={sectionRefresh.overview ?? 0}
                isActive={activeSection === "overview"}
              />
            </div>
          )}
          {activeSection === "qr" && <QrTerminalView refreshSignal={sectionRefresh.qr ?? 0} />}
          {visitedSections.has("attendance") && (
            <div className={activeSection === "attendance" ? "block" : "hidden"}>
              <AttendanceView
                refreshSignal={sectionRefresh.attendance ?? 0}
                isActive={activeSection === "attendance"}
                onResolved={() => setBadgeRefresh((s) => s + 1)}
              />
            </div>
          )}
          {visitedSections.has("employees") && (
            <div className={activeSection === "employees" ? "block" : "hidden"}>
              <EmployeesView
                refreshSignal={sectionRefresh.employees ?? 0}
                isActive={activeSection === "employees"}
              />
            </div>
          )}
          {visitedSections.has("shifts") && (
            <div className={activeSection === "shifts" ? "block" : "hidden"}>
              <ShiftsPoliciesView refreshSignal={sectionRefresh.shifts ?? 0} />
            </div>
          )}
          {visitedSections.has("payroll") && (
            <div className={activeSection === "payroll" ? "block" : "hidden"}>
              <PayrollView refreshSignal={sectionRefresh.payroll ?? 0} />
            </div>
          )}
          {visitedSections.has("devices") && (
            <div className={activeSection === "devices" ? "block" : "hidden"}>
              <DevicesView refreshSignal={sectionRefresh.devices ?? 0} />
            </div>
          )}
          {activeSection === "office" && (
            <OfficeSettingsView
              refreshSignal={sectionRefresh.office ?? 0}
              onTenantDisplayChange={(display) => setOfficeSubtitle(display)}
            />
          )}
          {activeSection === "branches" && (
            <BranchesView refreshSignal={sectionRefresh.branches ?? 0} />
          )}
          {activeSection === "admins" && (
            <AdminsView refreshSignal={sectionRefresh.admins ?? 0} />
          )}
          {activeSection === "licenses" && (
            <LicenseKeysView
              access={adminAccess}
              onAccessChanged={triggerActiveRefresh}
              refreshSignal={sectionRefresh.licenses ?? 0}
            />
          )}
          {activeSection === "franchise" && (
            <FranchiseView refreshSignal={sectionRefresh.franchise ?? 0} />
          )}
        </Suspense>
      </AppShell>

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        access={adminAccess}
        onAccessChanged={triggerActiveRefresh}
        onOpenSetupGuide={
          user.role === "OWNER"
            ? () => {
                setSettingsOpen(false);
                setShowGuide(true);
              }
            : undefined
        }
        onOrganizationUpdated={(orgInfo) => {
          setOfficeSubtitle(formatTenantDisplay(orgInfo.name, orgInfo.locationLabel));
          triggerActiveRefresh();
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={commandItems}
        placeholder={t.app.searchPlaceholder}
      />
    </>
  );
}

export function App() {
  return (
    <PreferencesProvider>
      <ToastProvider>
        <AuthProvider>
          <UpdateProvider>
            <UpdateNotificationCard />
            <WorkspaceRouter />
          </UpdateProvider>
        </AuthProvider>
      </ToastProvider>
    </PreferencesProvider>
  );
}

export default App;
