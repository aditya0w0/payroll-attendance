import React, { useEffect, useMemo, useState } from "react";
import {
  ClipboardCheck,
  Clock,
  LayoutDashboard,
  MapPin,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { Badge } from "@/components/hig/Badge";
import { formatShortcut, isMacOS } from "@/core/platform";
import { subscribeNetworkHealth, type NetworkHealth } from "@/core/transport";

export type NavSectionId =
  | "overview"
  | "qr"
  | "attendance"
  | "employees"
  | "shifts"
  | "payroll"
  | "office"
  | "devices";

export interface NavEntry {
  id: NavSectionId;
  group: "operations" | "workforce" | "security";
  label: string;
  shortcut: string;
  icon: React.ReactNode;
}

export function useNavEntries(): NavEntry[] {
  const { t } = usePreferences();
  return useMemo(
    () => [
      {
        id: "overview",
        group: "operations",
        label: t.nav.overview,
        shortcut: formatShortcut("1"),
        icon: <LayoutDashboard className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "qr",
        group: "operations",
        label: t.nav.qrTerminal,
        shortcut: formatShortcut("2"),
        icon: <QrCode className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "attendance",
        group: "operations",
        label: t.nav.attendance,
        shortcut: formatShortcut("3"),
        icon: <ClipboardCheck className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "employees",
        group: "workforce",
        label: t.nav.employees,
        shortcut: formatShortcut("4"),
        icon: <Users className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "shifts",
        group: "workforce",
        label: t.nav.shifts,
        shortcut: formatShortcut("5"),
        icon: <Clock className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "payroll",
        group: "workforce",
        label: t.nav.payroll,
        shortcut: formatShortcut("6"),
        icon: <Wallet className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "office",
        group: "security",
        label: t.nav.office,
        shortcut: formatShortcut("7"),
        icon: <MapPin className="w-4 h-4 stroke-[1.75]" />,
      },
      {
        id: "devices",
        group: "security",
        label: t.nav.devices,
        shortcut: formatShortcut("8"),
        icon: <Shield className="w-4 h-4 stroke-[1.75]" />,
      },
    ],
    [t]
  );
}

export function AppShell({
  activeSection,
  onSelectSection,
  onOpenSettings,
  onOpenPalette,
  onRefresh,
  badges,
  officeSubtitle,
  children,
}: {
  activeSection: NavSectionId;
  onSelectSection: (id: NavSectionId) => void;
  onOpenSettings: () => void;
  onOpenPalette: () => void;
  onRefresh: () => void;
  badges?: Partial<Record<NavSectionId, number>>;
  officeSubtitle?: string;
  children: React.ReactNode;
}) {
  const { user, isNativeDesktop } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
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
  const entries = useNavEntries();

  const currentEntry = entries.find((e) => e.id === activeSection) ?? entries[0];

  const groups: Array<{ key: "operations" | "workforce" | "security"; title: string }> = [
    { key: "operations", title: t.nav.groups.operations },
    { key: "workforce", title: t.nav.groups.workforce },
    { key: "security", title: t.nav.groups.security },
  ];

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-canvas text-ink">
      {/* Translucent macOS Sidebar */}
      <aside className="w-[244px] xl:w-[268px] shrink-0 h-full flex flex-col border-r border-line bg-sidebar select-none">
        {/* Traffic-light safe area on macOS; compact native spacing on Windows/Linux */}
        <div
          data-tauri-drag-region
          className={`${isMacOS ? "pt-9 pb-3" : "py-3.5"} px-4 flex items-center gap-2.5 border-b border-separator`}
        >
          <div className="w-7 h-7 rounded-lg bg-accent text-white flex items-center justify-center shrink-0">
            <Shield className="w-3.5 h-3.5 stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-tight leading-tight truncate">
              {t.app.name}
            </div>
            <div className="text-[11px] text-muted leading-tight truncate">
              {officeSubtitle || t.app.subtitle}
            </div>
          </div>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {groups.map((grp) => (
            <div key={grp.key}>
              <div className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">
                {grp.title}
              </div>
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
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[9px] text-[13px] font-medium transition-colors text-left ${
                          active
                            ? "bg-accent text-white"
                            : "text-ink hover:bg-pill"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`shrink-0 ${
                              active ? "text-white" : "text-muted"
                            }`}
                          >
                            {item.icon}
                          </span>
                          <span className="leading-snug truncate">{item.label}</span>
                        </span>
                        {badgeCount > 0 && (
                          <span
                            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0 ${
                              active
                                ? "bg-white/25 text-white"
                                : "bg-danger text-white"
                            }`}
                          >
                            {badgeCount}
                          </span>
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
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] hover:bg-pill transition-colors text-left"
          >
            {user?.picture && !avatarFailed ? (
              <img
                src={user.picture}
                alt={user.name || user.username}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-7 h-7 rounded-full object-cover border border-line shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-accent-tint text-accent flex items-center justify-center text-[11px] font-semibold shrink-0">
                {(user?.name || user?.username || "O").slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium truncate">
                {user?.name || user?.username || "Owner"}
              </div>
              <div className="text-[11px] text-muted truncate">
                {user?.email}
              </div>
            </div>
            <Settings className="w-3.5 h-3.5 text-muted shrink-0" />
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
              className="h-8 px-3 rounded-[8px] bg-canvas border border-line text-[12px] text-muted hover:text-ink flex items-center gap-2 transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.app.searchPlaceholder}</span>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-pill font-mono">
                {formatShortcut("K")}
              </kbd>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              title={`${t.app.refresh} (${formatShortcut("R")})`}
              className="w-8 h-8 rounded-[8px] border border-line bg-surface hover:bg-pill flex items-center justify-center text-muted hover:text-ink transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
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
