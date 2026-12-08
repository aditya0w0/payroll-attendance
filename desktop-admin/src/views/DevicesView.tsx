import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, RotateCcw, ShieldAlert, Smartphone } from "lucide-react";
import type { DeviceRegistrationItem, DeviceUnlockRequestItem } from "@/domain/models";
import { deviceService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatDateTime } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Badge } from "@/components/hig/Badge";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { ConfirmSheet } from "@/components/hig/ConfirmSheet";
import { AuditLogsView } from "@/views/AuditLogsView";

const AVATAR_BG = [
  "bg-[#0071E3]",
  "bg-[#FF9500]",
  "bg-[#34C759]",
  "bg-[#5856D6]",
  "bg-[#AF52DE]",
  "bg-[#FF2D55]",
  "bg-[#00C7BE]",
];

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_BG[Math.abs(hash) % AVATAR_BG.length];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function formatRelativeSeen(iso: string, locale: "en" | "id"): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  const diffMin = Math.floor((Date.now() - dt.getTime()) / 60000);
  if (diffMin < 1) return locale === "id" ? "Baru saja" : "Just now";
  if (diffMin < 60) {
    return locale === "id" ? `${diffMin} menit lalu` : `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return locale === "id" ? `${diffHours} jam lalu` : `${diffHours}h ago`;
  }
  return formatDateTime(iso, locale);
}

export function DevicesView({ refreshSignal }: { refreshSignal: number }) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [tab, setTab] = useState<"devices" | "requests" | "logs">("devices");
  const [devices, setDevices] = useState<DeviceRegistrationItem[]>([]);
  const [requests, setRequests] = useState<DeviceUnlockRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    destructive: boolean;
    run: () => Promise<unknown>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await deviceService.list();
      setDevices(res.devices);
      setRequests(res.unlockRequests);
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === "PENDING"),
    [requests]
  );

  const pendingUserIds = useMemo(
    () => new Set(pendingRequests.map((r) => r.userId)),
    [pendingRequests]
  );

  const sortedRequests = useMemo(() => {
    return [...requests].sort((a, b) => {
      if (a.status === "PENDING" && b.status !== "PENDING") return -1;
      if (a.status !== "PENDING" && b.status === "PENDING") return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [requests]);

  const actionBusyRef = useRef(false);

  const handleAction = async (fn: () => Promise<unknown>) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      await fn();
      await load();
      showToast(t.app.save, "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      actionBusyRef.current = false;
    }
  };

  const runConfirmed = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      await pendingConfirm.run();
      setPendingConfirm(null);
      await load();
      showToast(t.app.save, "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            {
              value: "devices",
              label: isId ? "Perangkat Terdaftar" : t.devices.tabDevices,
            },
            {
              value: "requests",
              label: isId ? "Permintaan Ganti HP" : t.devices.tabRequests,
              count: pendingRequests.length > 0 ? pendingRequests.length : undefined,
            },
            {
              value: "logs",
              label: isId ? "Log Keamanan & Kecurangan" : "Security & Fraud Logs",
            },
          ]}
        />
      </div>

      {error && tab !== "logs" && (
        <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />
      )}

      {tab === "devices" ? (
        <Card padding="none">
          {loading && devices.length === 0 ? (
            <EmptyState title={t.app.loading} />
          ) : devices.length === 0 ? (
            <EmptyState title={t.app.noData} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--hig-separator)] text-[11px] font-semibold uppercase tracking-wider text-[var(--hig-text-tertiary)]">
                    <th className="py-3 px-5">{isId ? "Karyawan" : t.dashboard.employee}</th>
                    <th className="py-3 px-4">{isId ? "Perangkat" : t.devices.deviceName}</th>
                    <th className="py-3 px-4">
                      {isId ? "Sistem Operasi" : t.devices.platform}
                    </th>
                    <th className="py-3 px-4">{t.devices.lastSeen}</th>
                    <th className="py-3 px-4">{t.app.status}</th>
                    <th className="py-3 px-5 text-right">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hig-separator)] text-[13px]">
                  {devices.map((d) => {
                    const empName =
                      d.user?.employeeProfile?.fullName || d.user?.username || d.userId;
                    const empCode = d.user?.employeeProfile?.employeeId;
                    const hasPendingSwap = pendingUserIds.has(d.userId);
                    const isWarning =
                      hasPendingSwap || d.status.toUpperCase() === "WARNING";

                    return (
                      <tr
                        key={d.id}
                        className="hover:bg-[var(--hig-surface-alt)] transition-colors"
                      >
                        <td className="py-3.5 px-5">
                          <div className="font-semibold text-[var(--hig-text)]">
                            {empName}
                          </div>
                          <div className="text-[11px] text-[var(--hig-text-secondary)]">
                            {empCode ? `${empCode} · ` : ""}
                            {d.user?.email}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)] flex items-center justify-center shrink-0">
                              <Smartphone className="w-4 h-4 text-[var(--hig-text-secondary)]" />
                            </div>
                            <div>
                              <div className="font-medium text-[var(--hig-text)]">
                                {d.deviceName}
                              </div>
                              <div className="text-[11px] text-[var(--hig-text-tertiary)]">
                                {d.assuranceTier || "STANDARD"}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-[var(--hig-text-secondary)]">
                          {d.platform}
                        </td>

                        <td className="py-3.5 px-4 tabular-nums text-[12.5px] text-[var(--hig-text-secondary)]">
                          {formatRelativeSeen(d.lastSeenAt, locale)}
                        </td>

                        <td className="py-3.5 px-4">
                          {!d.isActive ? (
                            <Badge tone="red">{isId ? "Dicabut" : "Revoked"}</Badge>
                          ) : isWarning ? (
                            <Badge tone="orange">
                              {hasPendingSwap
                                ? isId
                                  ? "Minta Ganti"
                                  : "Swap Pending"
                                : isId
                                ? "Waspada"
                                : "Warning"}
                            </Badge>
                          ) : (
                            <Badge tone="green">
                              {isId ? "Terikat Aman" : "Securely Bound"}
                            </Badge>
                          )}
                        </td>

                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setPendingConfirm({
                                  title: isId ? "Reset Ikatan Perangkat" : "Reset Device Binding",
                                  description: t.devices.confirmReset,
                                  confirmLabel: t.devices.reset,
                                  destructive: false,
                                  run: () =>
                                    deviceService.resetDevice(
                                      d.userId,
                                      "Owner desktop reset"
                                    ),
                                })
                              }
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{t.devices.reset}</span>
                            </Button>
                            {d.isActive && (
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() =>
                                  setPendingConfirm({
                                    title: isId ? "Cabut Akses Perangkat" : "Revoke Device Access",
                                    description: t.devices.confirmRevoke,
                                    confirmLabel: t.devices.revoke,
                                    destructive: true,
                                    run: () =>
                                      deviceService.revokeAccess(
                                        d.userId,
                                        "Owner desktop revoke"
                                      ),
                                  })
                                }
                              >
                                {t.devices.revoke}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : tab === "requests" ? (
        loading && requests.length === 0 ? (
          <Card>
            <EmptyState title={t.app.loading} />
          </Card>
        ) : sortedRequests.length === 0 ? (
          <Card>
            <EmptyState
              title={
                isId
                  ? "Tidak ada permintaan ganti perangkat"
                  : "No device reset requests"
              }
              description={
                isId
                  ? "Permintaan reset HP dari karyawan akan muncul di sini untuk persetujuan Anda."
                  : "Employee requests to switch to a new phone will appear here for your approval."
              }
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {sortedRequests.map((r) => {
              const empName =
                r.user?.employeeProfile?.fullName || r.user?.username || r.userId;
              const isPending = r.status === "PENDING";

              return (
                <Card key={r.id} className="p-4 sm:p-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-full ${avatarColor(
                          empName
                        )} text-white text-[13px] font-semibold flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        {initialsOf(empName)}
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14.5px] font-semibold text-[var(--hig-text)]">
                            {empName}
                          </span>
                          <Badge
                            tone={
                              isPending
                                ? "orange"
                                : r.status === "APPROVED"
                                ? "green"
                                : "neutral"
                            }
                          >
                            {isPending
                              ? isId
                                ? "Permintaan Reset Perangkat"
                                : "Device Reset Request"
                              : r.status}
                          </Badge>
                          <span className="text-[11.5px] text-[var(--hig-text-tertiary)] tabular-nums">
                            {formatDateTime(r.createdAt, locale)}
                          </span>
                        </div>

                        {/* Device Transition Line */}
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                          <span className="text-[var(--hig-text-secondary)]">
                            {isId ? "Perpindahan:" : "Switch:"}
                          </span>
                          <span className="font-medium text-[var(--hig-text)]">
                            {r.previousDeviceName ||
                              (isId ? "Perangkat Sebelumnya" : "Previous Device")}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[var(--hig-text-tertiary)] shrink-0" />
                          <span className="font-semibold text-[var(--hig-accent)]">
                            {r.requestedDeviceName}
                          </span>
                          <Badge
                            tone={
                              r.riskScore >= 60
                                ? "red"
                                : r.riskScore >= 30
                                ? "orange"
                                : "green"
                            }
                          >
                            <ShieldAlert className="w-3 h-3 mr-1" />
                            {t.devices.riskScore} {r.riskScore}/100
                          </Badge>
                        </div>

                        {/* Reason Quote */}
                        {r.reason && (
                          <p className="text-[12.5px] text-[var(--hig-text-secondary)] leading-relaxed">
                            "{r.reason}"
                          </p>
                        )}
                      </div>
                    </div>

                    {isPending && (
                      <div className="flex items-center gap-2 shrink-0 sm:self-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            handleAction(() =>
                              deviceService.rejectRequest(r.id, "Rejected by Owner")
                            )
                          }
                        >
                          {t.devices.reject}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            handleAction(() => deviceService.approveRequest(r.id))
                          }
                        >
                          {isId ? "Setujui Reset" : t.devices.approve}
                        </Button>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <AuditLogsView refreshSignal={refreshSignal} />
      )}

      <ConfirmSheet
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ""}
        description={pendingConfirm?.description ?? ""}
        confirmLabel={pendingConfirm?.confirmLabel ?? t.app.confirm}
        cancelLabel={t.app.cancel}
        destructive={pendingConfirm?.destructive ?? true}
        loading={confirmBusy}
        onConfirm={() => void runConfirmed()}
        onClose={() => setPendingConfirm(null)}
      />
    </div>
  );
}
