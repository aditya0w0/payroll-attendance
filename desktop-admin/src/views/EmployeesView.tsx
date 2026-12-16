import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Copy, KeyRound, Plus, RefreshCw, Search, Shield, SlidersHorizontal, Trash2 } from "lucide-react";
import type {
  AccountStatus,
  EmployeeItem,
  EmploymentStatus,
  OrganizationInfo,
  ShiftItem,
} from "@/domain/models";
import { employeeService, organizationService, shiftPolicyService } from "@/services";
import type { EmployeePairingCode } from "@/services/employeeService";
import { DomainError } from "@/core/errors";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatIdr } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/hig/Badge";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { ConfirmSheet } from "@/components/hig/ConfirmSheet";
import { QrCodeImage } from "@/components/hig/QrCodeImage";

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

function formatShiftPill(shift: ShiftItem | undefined, isId: boolean): string {
  if (!shift) return "—";
  const shortName = shift.name.split("—")[0].trim();
  const days = shift.applicableDays
    .split(",")
    .map((d) => parseInt(d.trim(), 10))
    .filter((d) => !Number.isNaN(d));
  const labelsId = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const labelsEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const labels = isId ? labelsId : labelsEn;
  if (days.length >= 2) {
    return `${shortName} · ${labels[days[0]]}–${labels[days[days.length - 1]]}`;
  }
  return shortName;
}

export function EmployeesView({ refreshSignal }: { refreshSignal: number }) {
  const { config } = useAuth();
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [org, setOrg] = useState<OrganizationInfo | null>(null);
  const [regeneratingCode, setRegeneratingCode] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<"invite" | "manual">("invite");
  const [showLoginFields, setShowLoginFields] = useState(false);
  const [editing, setEditing] = useState<EmployeeItem | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<EmployeeItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [issuingPairingForId, setIssuingPairingForId] = useState<string | null>(null);
  const [pairingModal, setPairingModal] = useState<{
    employeeId: string;
    employeeName: string;
    employeeCode: string;
    pairingCode: EmployeePairingCode;
  } | null>(null);

  // Create form state (6 primary mockup fields + optional login credentials)
  const [fullName, setFullName] = useState("");
  const [position, setPosition] = useState("");
  const [salaryScheme, setSalaryScheme] = useState<"DAILY" | "MONTHLY">("DAILY");
  const [salaryInput, setSalaryInput] = useState("150000");
  const [shiftId, setShiftId] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [initialPassword, setInitialPassword] = useState("");
  const [employmentStatus, setEmploymentStatus] = useState<EmploymentStatus>("PERMANENT");

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editPosition, setEditPosition] = useState("");
  const [editBankAccount, setEditBankAccount] = useState("");
  const [editSalary, setEditSalary] = useState("");
  const [editShiftId, setEditShiftId] = useState("");
  const [editEmployment, setEditEmployment] = useState<EmploymentStatus>("PERMANENT");
  const [editStatus, setEditStatus] = useState<AccountStatus>("ACTIVE");
  const [editReason, setEditReason] = useState("");

  const joinCode = org?.joinCode || "";
  const portalUrl = joinCode
    ? `${config.apiBaseUrl.replace(/\/+$/, "")}/join?code=${encodeURIComponent(joinCode)}`
    : `${config.apiBaseUrl.replace(/\/+$/, "")}/join`;

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [empList, shiftList, orgInfo] = await Promise.all([
        employeeService.list(),
        shiftPolicyService.listShifts(),
        organizationService.get().catch(() => null),
      ]);
      setEmployees((prev) => {
        if (silent && prev.length > 0 && empList.length > prev.length) {
          const prevIds = new Set(prev.map((e) => e.id));
          const newcomers = empList.filter((e) => !prevIds.has(e.id));
          if (newcomers.length > 0) {
            showToast(
              isId
                ? `Karyawan baru bergabung: ${newcomers.map((n) => n.fullName).join(", ")}`
                : `New employee joined: ${newcomers.map((n) => n.fullName).join(", ")}`,
              "success"
            );
          }
        }
        return empList;
      });
      setShifts(shiftList);
      if (orgInfo) setOrg(orgInfo);
      setShiftId((prev) => prev || shiftList[0]?.id || "");
    } catch (err) {
      if (!silent) {
        setError(DomainError.fromUnknown(err).message);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [isId, showToast]);

  const handleRegenerateJoinCode = async () => {
    setRegeneratingCode(true);
    try {
      const updated = await organizationService.update({ regenerateJoinCode: true });
      setOrg(updated);
      showToast(
        isId ? `Kode gabung baru: ${updated.joinCode}` : `New join code: ${updated.joinCode}`,
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setRegeneratingCode(false);
    }
  };

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  // Live auto-refresh: poll every 4s while Invite/Pairing QR sheet is open (catches new sign-ups immediately!)
  // and every 20s in the background, plus whenever the Desktop window regains focus.
  useEffect(() => {
    const intervalMs = (createOpen && createTab === "invite") || pairingModal ? 4000 : 20000;
    const timer = window.setInterval(() => {
      void load({ silent: true });
    }, intervalMs);
    const onFocus = () => void load({ silent: true });
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load, createOpen, createTab, pairingModal]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => {
      return (
        e.fullName.toLowerCase().includes(q) ||
        e.employeeId.toLowerCase().includes(q) ||
        e.user.email.toLowerCase().includes(q) ||
        (e.position || "").toLowerCase().includes(q) ||
        (e.bankAccount || "").toLowerCase().includes(q) ||
        (e.user.deviceRegistration?.deviceName || "").toLowerCase().includes(q)
      );
    });
  }, [employees, query]);

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(`${joinCode} — ${portalUrl}`);
      showToast(
        isId ? "Kode gabung disalin ke clipboard." : "Join code copied to clipboard.",
        "success"
      );
    } catch {
      showToast(joinCode, "info");
    }
  };

  const handleIssuePairingCode = async (emp: { id: string; fullName: string; employeeId: string }) => {
    setIssuingPairingForId(emp.id);
    try {
      const res = await employeeService.issuePairingCode(emp.id);
      setPairingModal({
        employeeId: emp.id,
        employeeName: res.employee.fullName,
        employeeCode: res.employee.employeeId,
        pairingCode: res.pairingCode,
      });
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setIssuingPairingForId(null);
    }
  };

  const handleCopyPairingCode = async () => {
    if (!pairingModal) return;
    const formatted = pairingModal.pairingCode.formattedCode;
    try {
      await navigator.clipboard.writeText(formatted);
      showToast(
        isId ? `Kode login ${formatted} disalin.` : `Login code ${formatted} copied.`,
        "success"
      );
    } catch {
      showToast(formatted, "info");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const cleanName = fullName.trim();
      const parsedAmount = parseInt(salaryInput.replace(/[^0-9]/g, ""), 10) || 0;
      const computedDailySalary =
        salaryScheme === "MONTHLY" ? Math.round(parsedAmount / 22) : parsedAmount;

      const created = await employeeService.create({
        fullName: cleanName,
        ...(employeeCode.trim() ? { employeeId: employeeCode.trim() } : {}),
        ...(username.trim() ? { username: username.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(initialPassword.trim() ? { initialPassword: initialPassword.trim() } : {}),
        dailySalary: computedDailySalary,
        shiftId: shiftId || shifts[0]?.id || "",
        employmentStatus,
        position: position.trim() || null,
        bankAccount: bankAccount.trim() || null,
      });

      setCreateOpen(false);
      setFullName("");
      setPosition("");
      setSalaryScheme("DAILY");
      setSalaryInput("150000");
      setBankAccount("");
      setEmployeeCode("");
      setUsername("");
      setEmail("");
      setInitialPassword("");
      setShowLoginFields(false);
      showToast(t.employees.createdSuccess, "success");

      if (created.pairingCode && created.employee) {
        setPairingModal({
          employeeId: created.employee.id,
          employeeName: created.employee.fullName || cleanName,
          employeeCode: created.employee.employeeId || "",
          pairingCode: created.pairingCode,
        });
      }
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (emp: EmployeeItem) => {
    setEditing(emp);
    setEditName(emp.fullName);
    setEditPosition(emp.position ?? "");
    setEditBankAccount(emp.bankAccount ?? "");
    setEditSalary(String(emp.dailySalary));
    setEditShiftId(emp.shiftId);
    setEditEmployment(emp.employmentStatus);
    setEditStatus(emp.user.status);
    setEditReason("");
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSubmitting(true);
    try {
      const parsedSalary = parseInt(editSalary, 10);
      if (!Number.isFinite(parsedSalary) || parsedSalary <= 0) {
        showToast(
          isId ? "Gaji harian harus lebih besar dari Rp 0." : "Daily salary must be greater than Rp 0.",
          "error"
        );
        setSubmitting(false);
        return;
      }
      await employeeService.update(editing.id, {
        fullName: editName.trim(),
        position: editPosition.trim() || null,
        bankAccount: editBankAccount.trim() || null,
        dailySalary: parsedSalary,
        shiftId: editShiftId,
        employmentStatus: editEmployment,
        status: editStatus,
        reason: editReason.trim() || undefined,
      });

      setEditing(null);
      showToast(t.employees.updatedSuccess, "success");
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTarget) return;
    setDeleting(true);
    try {
      await employeeService.remove(
        confirmDeleteTarget.id,
        editReason.trim() || undefined
      );
      showToast(
        isId
          ? `Karyawan ${confirmDeleteTarget.fullName} berhasil dihapus.`
          : `Employee ${confirmDeleteTarget.fullName} deleted.`,
        "success"
      );
      setConfirmDeleteTarget(null);
      setEditing(null);
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            className="hig-input pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isId ? "Cari nama, ID, perangkat, atau bank..." : t.employees.searchPlaceholder
            }
          />
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            loading={loading}
            onClick={() => void load()}
            title={isId ? "Segarkan daftar karyawan" : "Refresh employee list"}
          >
            <RefreshCw className="w-4 h-4" />
          </Button>
          <Button
            variant="primary"
            size="md"
            onClick={() => {
              setCreateTab("invite");
              setShowLoginFields(false);
              setCreateOpen(true);
            }}
          >
            <Plus className="w-4 h-4" />
            <span>{isId ? "Tambah / Invite Karyawan" : "Add / Invite Employee"}</span>
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      <Card padding="none">
        {loading && employees.length === 0 ? (
          <EmptyState title={t.app.loading} />
        ) : filtered.length === 0 ? (
          <EmptyState title={t.app.noData} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{isId ? "Karyawan" : "Employee"}</TableHead>
                <TableHead>{isId ? "Gaji Pokok" : "Base Salary"}</TableHead>
                <TableHead>{isId ? "Jadwal Shift" : "Shift Schedule"}</TableHead>
                <TableHead>{isId ? "Perangkat Terikat" : "Bound Device"}</TableHead>
                <TableHead>{isId ? "Rekening Gaji" : "Bank Account"}</TableHead>
                <TableHead className="text-right">{t.app.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((emp) => {
                const dev = emp.user.deviceRegistration;
                return (
                  <TableRow key={emp.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-9 h-9 rounded-full text-white text-[12px] font-bold flex items-center justify-center shrink-0 ${avatarColor(
                            emp.fullName
                          )}`}
                        >
                          {initialsOf(emp.fullName)}
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-ink">{emp.fullName}</span>
                            <span className="text-[11px] text-subtle tabular-nums">
                              {emp.employeeId}
                            </span>
                          </div>
                          <div className="text-[11.5px] text-muted">
                            {emp.position || emp.employmentStatus}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span className="font-semibold text-ink">{formatIdr(emp.dailySalary)}</span>
                      <span className="text-[11.5px] text-muted"> / {isId ? "hari" : "day"}</span>
                    </TableCell>
                    <TableCell>
                      <Badge tone="blue">{formatShiftPill(emp.shift, isId)}</Badge>
                    </TableCell>
                    <TableCell>
                      {dev ? (
                        <div>
                          <div className="font-medium text-[12.5px] text-ink">{dev.deviceName}</div>
                          <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                dev.isActive ? "bg-success" : "bg-warning"
                              }`}
                            />
                            <span
                              className={
                                dev.isActive
                                  ? "text-success font-medium"
                                  : "text-warning font-medium"
                              }
                            >
                              {dev.isActive
                                ? isId
                                  ? "Aktif"
                                  : "Active"
                                : isId
                                ? "Dicabut"
                                : "Revoked"}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-[12px] text-subtle">
                          {isId ? "Belum terikat" : "Unbound"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-[12.5px] text-muted tabular-nums">
                      {emp.bankAccount || "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openEdit(emp)}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                        <span>{isId ? "Kelola" : "Manage"}</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      {/* Add / Invite Employee Sheet — Matches Mockup #1 */}
      <Sheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={isId ? "Tambah / Invite Karyawan" : "Add / Invite Employee"}
        footer={
          createTab === "invite" ? (
            <Button variant="secondary" className="w-full" onClick={() => setCreateOpen(false)}>
              {isId ? "Selesai" : "Done"}
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setCreateOpen(false)}>
                {t.app.cancel}
              </Button>
              <Button type="submit" form="create-emp-form" variant="primary" loading={submitting}>
                {isId ? "Simpan & Buat Kode Login" : "Save & Generate Login Code"}
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1">
            <SegmentedControl
              value={createTab}
              onChange={setCreateTab}
              options={[
                {
                  value: "invite",
                  label: isId ? "Invite Cepat (Kode Gabung)" : "Quick Invite (Join Code)",
                },
                { value: "manual", label: isId ? "Input Manual" : "Manual Entry" },
              ]}
            />
          </div>

          {createTab === "invite" ? (
            <div className="space-y-4 text-center pt-1">
              <p className="text-[12.5px] text-muted leading-relaxed">
                {isId
                  ? "Bagikan kode gabung atau QR ini ke WhatsApp karyawan. Mereka daftar sendiri dari HP dan perangkat langsung terikat otomatis tanpa perlu ketik password satu per satu."
                  : "Share this join code or QR with your staff. They register on their phone and their device binds automatically."}
              </p>

              <div className="relative inline-flex p-3 rounded-2xl bg-white border border-line shadow-xs">
                <QrCodeImage
                  value={portalUrl}
                  alt={isId ? "QR Gabung Toko" : "Store Join QR"}
                  className="w-[176px] h-[176px] rounded-md"
                  errorCorrectionLevel="H"
                />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-8 h-8 rounded-lg bg-accent text-white flex items-center justify-center shadow-sm ring-2 ring-white">
                    <Shield className="w-4 h-4 stroke-[2.2]" />
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-surface-alt border border-separator flex items-center justify-between gap-3 text-left">
                <div>
                  <div className="text-[11px] text-muted">
                    {isId ? "Kode Gabung Toko" : "Store Join Code"}
                  </div>
                  <div className="text-[18px] font-bold tracking-wider text-accent font-mono">
                    {joinCode}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={regeneratingCode}
                    onClick={() => void handleRegenerateJoinCode()}
                    title={isId ? "Buat kode baru" : "Regenerate join code"}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void handleCopyInvite()}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{isId ? "Salin Kode" : "Copy Code"}</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form id="create-emp-form" onSubmit={handleCreate} className="space-y-3.5">
              {/* Row 1: Nama Lengkap | Posisi */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Nama Lengkap" : t.employees.fullName}
                  </label>
                  <input
                    className="hig-input"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={isId ? "Contoh: Reza Mahendra" : "e.g. Reza Mahendra"}
                    required
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Posisi" : "Position"}
                  </label>
                  <input
                    className="hig-input"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder={isId ? "Barista" : "Barista"}
                  />
                </div>
              </div>

              {/* Row 2: Skema Gaji | Nominal Gaji (Rp) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Skema Gaji" : "Pay Scheme"}
                  </label>
                  <select
                    className="hig-input"
                    value={salaryScheme}
                    onChange={(e) =>
                      setSalaryScheme(e.target.value as "DAILY" | "MONTHLY")
                    }
                  >
                    <option value="DAILY">{isId ? "Harian" : "Daily"}</option>
                    <option value="MONTHLY">{isId ? "Bulanan (÷ 22 hari)" : "Monthly (÷ 22d)"}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Nominal Gaji (Rp)" : "Salary Amount (IDR)"}
                  </label>
                  <input
                    className="hig-input tabular-nums"
                    type="number"
                    min={0}
                    step={5000}
                    value={salaryInput}
                    onChange={(e) => setSalaryInput(e.target.value)}
                    placeholder="150000"
                    required
                  />
                </div>
              </div>

              {/* Row 3: Jadwal Shift | Rekening Gaji */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Jadwal Shift" : t.employees.shift}
                  </label>
                  <select
                    className="hig-input"
                    value={shiftId}
                    onChange={(e) => setShiftId(e.target.value)}
                    required
                  >
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatShiftPill(s, isId)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Rekening Gaji" : "Bank Account"}
                  </label>
                  <input
                    className="hig-input"
                    value={bankAccount}
                    onChange={(e) => setBankAccount(e.target.value)}
                    placeholder="BCA ••••8820"
                  />
                </div>
              </div>

              {/* Optional Login Credentials Drawer */}
              <div className="pt-2 border-t border-separator">
                <button
                  type="button"
                  onClick={() => setShowLoginFields((v) => !v)}
                  className="w-full flex items-center justify-between text-[12px] font-medium text-muted hover:text-ink py-1"
                >
                  <span>
                    {isId
                      ? "Atur ID & Kredensial Login (otomatis jika dikosongkan)"
                      : "Custom ID & Login Credentials (auto-generated if blank)"}
                  </span>
                  {showLoginFields ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {showLoginFields && (
                  <div className="mt-2.5 space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] font-medium mb-1">
                          {t.employees.employeeCode}
                        </label>
                        <input
                          className="hig-input"
                          value={employeeCode}
                          onChange={(e) => setEmployeeCode(e.target.value)}
                          placeholder={`EMP-${String(employees.length + 1).padStart(3, "0")}`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium mb-1">
                          {t.employees.employmentStatus}
                        </label>
                        <select
                          className="hig-input"
                          value={employmentStatus}
                          onChange={(e) =>
                            setEmploymentStatus(e.target.value as EmploymentStatus)
                          }
                        >
                          <option value="PERMANENT">PERMANENT</option>
                          <option value="CONTRACT">CONTRACT</option>
                          <option value="PROBATION">PROBATION</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11.5px] font-medium mb-1">
                          {t.employees.username}
                        </label>
                        <input
                          className="hig-input"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="auto"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium mb-1">
                          {t.employees.email}
                        </label>
                        <input
                          className="hig-input"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="auto"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium mb-1">
                          {t.employees.initialPassword}
                        </label>
                        <input
                          className="hig-input"
                          type="password"
                          minLength={6}
                          value={initialPassword}
                          onChange={(e) => setInitialPassword(e.target.value)}
                          placeholder="auto"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </form>
          )}
        </div>
      </Sheet>

      {/* Manage Employee Sheet (Edit + Pairing/Switch Phone + Delete) */}
      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={isId ? "Kelola Karyawan" : "Manage Employee"}
        subtitle={editing?.employeeId}
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <Button
              type="button"
              variant="ghost"
              className="text-danger hover:bg-danger/10 hover:text-danger"
              onClick={() => {
                if (editing) setConfirmDeleteTarget(editing);
              }}
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>{isId ? "Hapus" : "Delete"}</span>
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>
                {t.app.cancel}
              </Button>
              <Button type="submit" form="edit-emp-form" variant="primary" loading={submitting}>
                {t.app.save}
              </Button>
            </div>
          </div>
        }
      >
        {editing && (
          <div className="mb-4 p-3.5 rounded-xl bg-surface-alt border border-separator flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-ink">
                {editing.user.deviceRegistration?.isActive
                  ? isId
                    ? "Perangkat Terikat Aktif"
                    : "Active Bound Device"
                  : isId
                  ? "Belum Ada Perangkat Terikat"
                  : "No Bound Device Yet"}
              </div>
              <div className="text-[11.5px] text-muted truncate">
                {editing.user.deviceRegistration?.isActive
                  ? editing.user.deviceRegistration.deviceName
                  : isId
                  ? "Buat QR & kode login sekali pakai untuk karyawan ini."
                  : "Generate a single-use login QR & code for this employee."}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={issuingPairingForId === editing.id}
              onClick={async () => {
                const target = editing;
                await handleIssuePairingCode(target);
                setEditing(null);
              }}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>
                {editing.user.deviceRegistration?.isActive
                  ? isId
                    ? "Ganti HP"
                    : "Switch Phone"
                  : isId
                  ? "Kode Login"
                  : "Login Code"}
              </span>
            </Button>
          </div>
        )}
        <form id="edit-emp-form" onSubmit={handleUpdate} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.employees.fullName}</label>
              <input
                className="hig-input"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {isId ? "Posisi" : "Position"}
              </label>
              <input
                className="hig-input"
                value={editPosition}
                onChange={(e) => setEditPosition(e.target.value)}
                placeholder="Barista"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.employees.dailySalary}
              </label>
              <input
                className="hig-input tabular-nums"
                type="number"
                value={editSalary}
                onChange={(e) => setEditSalary(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {isId ? "Rekening Gaji" : "Bank Account"}
              </label>
              <input
                className="hig-input"
                value={editBankAccount}
                onChange={(e) => setEditBankAccount(e.target.value)}
                placeholder="BCA ••••8820"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.employees.shift}</label>
              <select
                className="hig-input"
                value={editShiftId}
                onChange={(e) => setEditShiftId(e.target.value)}
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.employees.employmentStatus}
              </label>
              <select
                className="hig-input"
                value={editEmployment}
                onChange={(e) => setEditEmployment(e.target.value as EmploymentStatus)}
              >
                <option value="PERMANENT">PERMANENT</option>
                <option value="CONTRACT">CONTRACT</option>
                <option value="PROBATION">PROBATION</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.employees.accountStatus}
              </label>
              <select
                className="hig-input"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5">
              {t.employees.changeReason}
            </label>
            <input
              className="hig-input"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder={isId ? "Catatan audit opsional" : "Optional audit note"}
            />
          </div>
        </form>
      </Sheet>

      {/* Passwordless Employee Pairing QR & Code Sheet (Onboarding + Phone Switch) */}
      <Sheet
        open={Boolean(pairingModal)}
        onClose={() => setPairingModal(null)}
        title={
          pairingModal?.pairingCode.purpose === "DEVICE_SWITCH"
            ? isId
              ? "Kode Login Ganti HP Karyawan"
              : "Employee Phone-Switch Login Code"
            : isId
            ? "QR & Kode Login Karyawan Baru"
            : "New Employee Pairing QR & Code"
        }
        footer={
          <Button variant="primary" className="w-full" onClick={() => setPairingModal(null)}>
            {isId ? "Selesai" : "Done"}
          </Button>
        }
      >
        {pairingModal && (
          <div className="space-y-4 text-center pt-1">
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span className="text-[15px] font-semibold text-ink">
                {pairingModal.employeeName}
              </span>
              {pairingModal.employeeCode && (
                <Badge tone="neutral">{pairingModal.employeeCode}</Badge>
              )}
              <Badge
                tone={pairingModal.pairingCode.purpose === "DEVICE_SWITCH" ? "orange" : "green"}
              >
                {pairingModal.pairingCode.purpose === "DEVICE_SWITCH"
                  ? isId
                    ? "Ganti HP · Berlaku 15 menit"
                    : "Phone Switch · 15 min TTL"
                  : isId
                  ? "Onboarding · Berlaku 24 jam"
                  : "Onboarding · 24h TTL"}
              </Badge>
            </div>

            <p className="text-[12.5px] text-muted leading-relaxed">
              {pairingModal.pairingCode.purpose === "DEVICE_SWITCH"
                ? isId
                  ? "Minta karyawan buka aplikasi AiraPay di HP barunya lalu pindai QR ini atau masukkan kode di bawah. Perangkat lama & Passkey lama akan langsung dicabut otomatis."
                  : "Ask the employee to open AiraPay on their new phone and scan this QR or enter the code below. Their old phone & Passkey will be revoked immediately."
                : isId
                ? "Minta karyawan buka aplikasi AiraPay di HP lalu pilih Pindai QR Login atau masukkan kode di bawah. Setelah masuk, mereka bisa mengaktifkan Passkey untuk pemulihan instan jika aplikasi terhapus."
                : "Ask the employee to open AiraPay on their phone and tap Scan Login QR or enter the code below. Once signed in, they can enable Passkey for instant recovery if they reinstall the app."}
            </p>

            <div className="relative inline-flex p-3.5 rounded-2xl bg-white border border-line shadow-xs">
              <QrCodeImage
                value={pairingModal.pairingCode.qrPayload}
                alt={isId ? "QR Login Karyawan" : "Employee Pairing QR"}
                className="w-[196px] h-[196px] rounded-md"
                errorCorrectionLevel="H"
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-8 h-8 rounded-lg bg-accent text-white flex items-center justify-center shadow-sm ring-2 ring-white">
                  <KeyRound className="w-4 h-4 stroke-[2.2]" />
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-surface-alt border border-separator flex items-center justify-between gap-3 text-left">
              <div>
                <div className="text-[11px] text-muted">
                  {isId ? "Kode Login Sekali Pakai" : "Single-Use Login Code"}
                </div>
                <div className="text-[20px] font-bold tracking-widest text-accent font-mono tabular-nums">
                  {pairingModal.pairingCode.formattedCode}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={issuingPairingForId === pairingModal.employeeId}
                  onClick={() =>
                    void handleIssuePairingCode({
                      id: pairingModal.employeeId,
                      fullName: pairingModal.employeeName,
                      employeeId: pairingModal.employeeCode,
                    })
                  }
                  title={isId ? "Buat kode baru" : "Regenerate code"}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleCopyPairingCode()}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{isId ? "Salin" : "Copy"}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </Sheet>
      <ConfirmSheet
        open={Boolean(confirmDeleteTarget)}
        onClose={() => setConfirmDeleteTarget(null)}
        title={isId ? "Hapus Karyawan Permanen?" : "Permanently Delete Employee?"}
        description={
          isId
            ? `Karyawan "${confirmDeleteTarget?.fullName || ""}" (${confirmDeleteTarget?.employeeId || ""}) beserta sesi login, perangkat terikat, dan riwayat presensinya akan dihapus dari workspace. Log audit kriptografi tetap terjaga.`
            : `Employee "${confirmDeleteTarget?.fullName || ""}" (${confirmDeleteTarget?.employeeId || ""}) along with active sessions, bound device, and attendance history will be removed from this workspace. Cryptographic audit logs remain intact.`
        }
        confirmLabel={isId ? "Ya, Hapus Karyawan" : "Yes, Delete Employee"}
        cancelLabel={t.app.cancel}
        destructive
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
