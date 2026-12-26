import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  ClipboardCheck,
  Clock,
  KeyRound,
  LayoutDashboard,
  MapPin,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { Badge } from "@/components/hig/Badge";
import { formatShortcut, isMacOS } from "@/core/platform";
import { subscribeNetworkHealth, type NetworkHealth } from "@/core/transport";

import type { AdminAccessInfo } from "@/domain/models";

export type NavSectionId =
  | "overview"
  | "qr"
  | "attendance"
  | "employees"
  | "shifts"
  | "payroll"
  | "office"
  | "devices"
  | "branches"
  | "admins"
  | "licenses"
  | "franchise";

export interface NavEntry {
  id: NavSectionId;
  group: "operations" | "workforce" | "security" | "organization";
  label: string;
  shortcut: string;
  icon: React.ReactNode;
  requiredPermission?: string;
}

export function useNavEntries(access?: AdminAccessInfo | null): NavEntry[] {
  const { t } = usePreferences();
  return useMemo(() => {
    const all: NavEntry[] = [
      {
        id: "overview",
        group: "operations",
        label: t.nav.overview,
        shortcut: formatShortcut("1"),
        icon: <LayoutDashboard className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "DASHBOARD_VIEW",
      },
      {
        id: "qr",
        group: "operations",
        label: t.nav.qrTerminal,
        shortcut: formatShortcut("2"),
        icon: <QrCode className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "DASHBOARD_VIEW",
      },
      {
        id: "attendance",
        group: "operations",
        label: t.nav.attendance,
        shortcut: formatShortcut("3"),
        icon: <ClipboardCheck className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "ATTENDANCE_VIEW",
      },
      {
        id: "employees",
        group: "workforce",
        label: t.nav.employees,
        shortcut: formatShortcut("4"),
        icon: <Users className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "EMPLOYEES_MANAGE",
      },
      {
        id: "shifts",
        group: "workforce",
        label: t.nav.shifts,
        shortcut: formatShortcut("5"),
        icon: <Clock className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "SHIFTS_MANAGE",
      },
      {
        id: "payroll",
        group: "workforce",
        label: t.nav.payroll,
        shortcut: formatShortcut("6"),
        icon: <Wallet className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "PAYROLL_VIEW",
      },
      {
        id: "office",
        group: "security",
        label: t.nav.office,
        shortcut: formatShortcut("7"),
        icon: <MapPin className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "OFFICE_MANAGE",
      },
      {
        id: "devices",
        group: "security",
        label: t.nav.devices,
        shortcut: formatShortcut("8"),
        icon: <Shield className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "DEVICES_MANAGE",
      },
      {
        id: "branches",
        group: "organization",
        label: t.nav.branches,
        shortcut: formatShortcut("9"),
        icon: <Building2 className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "BRANCHES_MANAGE",
      },
      {
        id: "admins",
        group: "organization",
        label: t.nav.admins,
        shortcut: "",
        icon: <UserCog className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "ADMINS_MANAGE",
      },
      {
        id: "licenses",
        group: "organization",
        label: t.nav.licenses,
        shortcut: "",
        icon: <KeyRound className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "PARTNER_LICENSES_MANAGE",
      },
      {
        id: "franchise",
        group: "organization",
        label: t.nav.franchise,
        shortcut: "",
        icon: <Network className="w-4 h-4 stroke-[1.75]" />,
        requiredPermission: "FRANCHISE_MANAGE",
      },
    ];

    if (!access) {
      // Hide Key License until access resolves so STANDARD clients never see a flash of reseller tools
      return all.filter((item) => item.id !== "licenses");
    }

    return all.filter((item) => {
      if (item.id === "office" && !access.isOwner && access.branchIds !== null) {
        return false;
      }
      if (!item.requiredPermission) return true;
      return access.permissions.includes(item.requiredPermission);
    });
  }, [t, access]);
}

export function AppShell({
  activeSection,
  onSelectSection,
  onOpenSettings,
  onOpenPalette,
  onRefresh,
  badges,
  officeSubtitle,
  access,
  children,
}: {
  activeSection: NavSectionId;
  onSelectSection: (id: NavSectionId) => void;
  onOpenSettings: () => void;
  onOpenPalette: () => void;
  onRefresh: () => void;
  badges?: Partial<Record<NavSectionId, number>>;
  officeSubtitle?: string;
  access?: AdminAccessInfo | null;
  children: React.ReactNode;
}) {
  const { user, isNativeDesktop } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [netHealth, setNetHealth] = useState<NetworkHealth>("online");
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false
  );

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.picture]);

  useEffect(() => {
    const unsub = subscribeNetworkHealth(setNetHealth);
    const onOffline = () => setBrowserOffline(true);
    const onOnline = () => setBrowserOffline(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      unsub();
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const { t, locale } = usePreferences();
  const entries = useNavEntries(access);

  const currentEntry = entries.find((e) => e.id === activeSection) ?? entries[0];

  const groups = (
    [
      { key: "operations", title: t.nav.groups.operations },
      { key: "workforce", title: t.nav.groups.workforce },
      { key: "security", title: t.nav.groups.security },
      { key: "organization", title: t.nav.groups.organization },
    ] as Array<{ key: "operations" | "workforce" | "security" | "organization"; title: string }>
  ).filter((g) => entries.some((e) => e.group === g.key));

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-canvas text-ink">
      {/* Collapsible Apple HIG Sidebar */}
      <aside
        className={`${
          sidebarCollapsed ? "w-[68px]" : "w-[244px] xl:w-[264px]"
        } shrink-0 h-full flex flex-col border-r border-line bg-sidebar select-none transition-[width] duration-150`}
      >
        {/* Traffic-light safe area on macOS; compact native spacing on Windows/Linux */}
        <div
          data-tauri-drag-region
          className={`${isMacOS ? "pt-9 pb-3" : "py-3.5"} ${
            sidebarCollapsed ? "px-2 justify-center" : "px-4 justify-between"
          } flex items-center gap-2 border-b border-separator`}
        >
          <div className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? "justify-center" : ""}`}>
            <div className="w-7 h-7 rounded-lg bg-accent-solid text-white flex items-center justify-center shrink-0">
              <Shield className="w-3.5 h-3.5 stroke-[2.2]" aria-hidden="true" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-[13px] font-semibold tracking-tight leading-tight truncate">
                  {t.app.name}
                </div>
                <div className="text-[11px] text-muted leading-tight truncate">
                  {officeSubtitle || t.app.subtitle}
                </div>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-expanded={true}
              aria-label={locale === "id" ? "Ciutkan sidebar" : "Collapse sidebar"}
              title={locale === "id" ? "Ciutkan sidebar" : "Collapse sidebar"}
              className="w-7 h-7 rounded-lg text-muted hover:text-ink hover:bg-pill flex items-center justify-center shrink-0 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label={locale === "id" ? "Navigasi utama" : "Main navigation"}
          className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4"
        >
          {sidebarCollapsed && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-expanded={false}
                aria-label={locale === "id" ? "Bentangkan sidebar" : "Expand sidebar"}
                title={locale === "id" ? "Bentangkan sidebar" : "Expand sidebar"}
                className="w-9 h-9 rounded-lg text-muted hover:text-ink hover:bg-pill flex items-center justify-center transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
          {groups.map((grp) => (
            <div key={grp.key}>
              {!sidebarCollapsed && (
                <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wide text-subtle">
                  {grp.title}
                </div>
              )}
              <div className="space-y-0.5">
                {entries
                  .filter((e) => e.group === grp.key)
                  .map((item) => {
                    const active = item.id === activeSection;
                    const badgeCount = badges?.[item.id] ?? 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectSection(item.id)}
                        aria-current={active ? "page" : undefined}
                        aria-label={sidebarCollapsed ? item.label : undefined}
                        title={sidebarCollapsed ? `${item.label} (${item.shortcut})` : undefined}
                        className={`relative w-full flex items-center ${
                          sidebarCollapsed ? "justify-center px-0 py-2.5" : "justify-between gap-2 px-2.5 py-2"
                        } rounded-lg text-[13px] font-medium transition-colors text-left ${
                          active
                            ? "bg-accent-solid text-white"
                            : "text-ink hover:bg-pill"
                        }`}
                      >
                        <span className={`flex items-center ${sidebarCollapsed ? "justify-center" : "gap-2.5 min-w-0"}`}>
                          <span
                            aria-hidden="true"
                            className={`shrink-0 ${
                              active ? "text-white" : "text-muted"
                            }`}
                          >
                            {item.icon}
                          </span>
                          {!sidebarCollapsed && (
                            <span className="leading-snug truncate">{item.label}</span>
                          )}
                        </span>
                        {badgeCount > 0 && !sidebarCollapsed && (
                          <span
                            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0 ${
                              active
                                ? "bg-white/25 text-white"
                                : "bg-danger-solid text-white"
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                        {badgeCount > 0 && sidebarCollapsed && (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-danger-solid"
                          />
                        )}
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Profile & Preferences */}
        <div className="p-2.5 border-t border-separator space-y-1">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={sidebarCollapsed ? t.settings.title : undefined}
            title={sidebarCollapsed ? t.settings.title : undefined}
            className={`w-full flex items-center ${
              sidebarCollapsed ? "justify-center px-0" : "gap-2.5 px-2.5"
            } py-2 rounded-lg hover:bg-pill transition-colors text-left`}
          >
            {user?.picture && !avatarFailed ? (
              <img
                src={user.picture}
                alt={user.name || user.username}
                width={28}
                height={28}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-7 h-7 rounded-full object-cover border border-line shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-accent-tint text-accent flex items-center justify-center text-[11px] font-semibold shrink-0">
                {(user?.name || user?.username || "O").slice(0, 1).toUpperCase()}
              </div>
            )}
            {!sidebarCollapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium truncate">
                    {user?.name || user?.username || "Owner"}
                  </div>
                  <div className="text-[11px] text-muted truncate">
                    {user?.email}
                  </div>
                </div>
                <Settings className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Pane */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* Unified 52px Toolbar */}
        <header
          data-tauri-drag-region
          className="h-[52px] shrink-0 px-5 border-b border-line bg-surface flex items-center justify-between gap-4 select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[15px] font-semibold tracking-tight truncate">
              {currentEntry.label}
            </h1>
            {browserOffline || netHealth === "degraded" ? (
              <Badge tone="orange">
                {locale === "id" ? "Koneksi Lambat · Cache" : "Poor Connection · Cached"}
              </Badge>
            ) : (
              <Badge tone={isNativeDesktop ? "green" : "neutral"}>
                {isNativeDesktop ? t.app.connected : t.app.previewMode}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenPalette}
              className="h-8 px-3 rounded-lg bg-canvas border border-control-line text-[12px] text-muted hover:text-ink flex items-center gap-2 transition-colors"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t.app.searchPlaceholder}</span>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-pill font-mono">
                {formatShortcut("K")}
              </kbd>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              aria-label={`${t.app.refresh} (${formatShortcut("R")})`}
              title={`${t.app.refresh} (${formatShortcut("R")})`}
              className="w-8 h-8 rounded-lg border border-control-line bg-surface hover:bg-pill flex items-center justify-center text-muted hover:text-ink transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Canvas */}
        <main className="flex-1 overflow-y-auto p-6 xl:p-8 2xl:p-10">
          <div className="w-full max-w-[1800px] mx-auto space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
