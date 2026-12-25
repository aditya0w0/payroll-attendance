import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileDown, FileText, Lock, Plus, Printer, Shield, SlidersHorizontal, Trash2 } from "lucide-react";
import type { OrganizationInfo, PayrollResponse, PayrollSummaryItem } from "@/domain/models";
import { employeeService, organizationService, payrollService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatDurationMinutes, formatIdr } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/hig/Badge";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";

const MONTH_NAMES_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const MONTH_NAMES_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function sanitizeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function getDefaultJakartaYearMonth(): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  const [y, m] = parts.split("-").map(Number);
  return { year: y || new Date().getFullYear(), month: m || new Date().getMonth() + 1 };
}

export function PayrollView({ refreshSignal }: { refreshSignal: number }) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const initialPeriod = useMemo(() => getDefaultJakartaYearMonth(), []);
  const [year, setYear] = useState(initialPeriod.year);
  const [yearInput, setYearInput] = useState(String(initialPeriod.year));
  const [month, setMonth] = useState(initialPeriod.month);
  const [data, setData] = useState<PayrollResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const loadSeqRef = useRef(0);
  const deletingAdjRef = useRef<Set<string>>(new Set());

  // Unified Compensation Sheet state (Bonus/Deduction + Base Salary & Bank Account)
  const [adjTargetId, setAdjTargetId] = useState<string | null>(null);
  const [compTab, setCompTab] = useState<"bonus" | "salary">("bonus");
  const [adjKind, setAdjKind] = useState<"bonus" | "deduction">("bonus");
  const [adjLabel, setAdjLabel] = useState("");
  const [adjAmount, setAdjAmount] = useState("");
  const [savingAdj, setSavingAdj] = useState(false);

  const [salaryScheme, setSalaryScheme] = useState<"HOURLY" | "DAILY" | "MONTHLY">("DAILY");
  const [salaryAmount, setSalaryAmount] = useState("");
  const [bankAccountInput, setBankAccountInput] = useState("");
  const [savingSalary, setSavingSalary] = useState(false);

  // Slip PDF Sheet state
  const [slipTargetId, setSlipTargetId] = useState<string | null>(null);
  const [orgProfile, setOrgProfile] = useState<OrganizationInfo | null>(null);

  const load = useCallback(async () => {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [res, org] = await Promise.all([
        payrollService.getPeriod(year, month),
        organizationService.get().catch(() => null),
      ]);
      if (reqId !== loadSeqRef.current) return;
      setData(res);
      if (org) setOrgProfile(org);
    } catch (err) {
      if (reqId !== loadSeqRef.current) return;
      setError(DomainError.fromUnknown(err).message);
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [year, month]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const adjTarget: PayrollSummaryItem | null = useMemo(
    () => data?.summaries.find((s) => s.employeeId === adjTargetId) ?? null,
    [data, adjTargetId]
  );

  const slipTarget: PayrollSummaryItem | null = useMemo(
    () => data?.summaries.find((s) => s.employeeId === slipTargetId) ?? null,
    [data, slipTargetId]
  );

  const totals = useMemo(() => {
    const rows = data?.summaries ?? [];
    const gross = rows.reduce((s, r) => s + r.grossEarnings, 0);
    const deductions = rows.reduce((s, r) => s + r.totalLateDeductions, 0);
    const bonusNet = rows.reduce((s, r) => s + (r.adjustmentsTotal ?? 0), 0);
    const net = rows.reduce((s, r) => s + r.netEarnings, 0);
    return { gross, deductions, bonusNet, net };
  }, [data]);

  const addAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjTarget) return;
    const rawNum = parseInt(adjAmount.replace(/[^0-9]/g, ""), 10);
    if (!rawNum || rawNum <= 0) return;

    const signedAmount = adjKind === "bonus" ? rawNum : -rawNum;
    const reasonText =
      adjLabel.trim() ||
      (adjKind === "bonus"
        ? isId
          ? "Bonus / THR"
          : "Bonus"
        : isId
        ? "Potongan Kasbon"
        : "Other Deduction");

    setSavingAdj(true);
    try {
      await payrollService.addAdjustment({
        year,
        month,
        employeeId: adjTarget.employeeId,
        amount: signedAmount,
        reason: reasonText,
      });
      setAdjLabel("");
      setAdjAmount("");
      showToast(isId ? "Tersimpan." : "Saved.", "success");
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSavingAdj(false);
    }
  };

  const openCompensationSheet = (item: PayrollSummaryItem, initialTab: "bonus" | "salary" = "bonus") => {
    setAdjTargetId(item.employeeId);
    setCompTab(initialTab);
    setAdjKind("bonus");
    setAdjLabel("");
    setAdjAmount("");
    if (item.salaryType === "HOURLY" && item.hourlyRate && item.hourlyRate > 0) {
      setSalaryScheme("HOURLY");
      setSalaryAmount(String(item.hourlyRate));
    } else {
      setSalaryScheme("DAILY");
      setSalaryAmount(String(item.dailySalary || 0));
    }
    setBankAccountInput(item.bankAccount || "");
  };

  const saveSalaryAndBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjTarget) return;
    const rawNum = parseInt(salaryAmount.replace(/[^0-9]/g, ""), 10);
    if (!Number.isFinite(rawNum) || rawNum <= 0) {
      showToast(
        isId ? "Nominal gaji harus lebih dari Rp 0." : "Salary amount must be greater than Rp 0.",
        "error"
      );
      return;
    }
    setSavingSalary(true);
    try {
      if (salaryScheme === "HOURLY") {
        await employeeService.update(adjTarget.employeeId, {
          salaryType: "HOURLY",
          hourlyRate: rawNum,
          bankAccount: bankAccountInput.trim() || null,
        });
      } else {
        const dailySalary = salaryScheme === "MONTHLY" ? Math.round(rawNum / 22) : rawNum;
        await employeeService.update(adjTarget.employeeId, {
          salaryType: "DAILY",
          hourlyRate: null,
          dailySalary,
          bankAccount: bankAccountInput.trim() || null,
        });
      }
      showToast(isId ? "Gaji dan rekening diperbarui." : "Salary and bank updated.", "success");
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSavingSalary(false);
    }
  };

  const removeAdjustment = async (adjId: string) => {
    if (deletingAdjRef.current.has(adjId)) return;
    deletingAdjRef.current.add(adjId);
    try {
      await payrollService.removeAdjustment(adjId);
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      deletingAdjRef.current.delete(adjId);
    }
  };

  const exportCsv = () => {
    if (!data?.summaries.length) return;
    const header = [
      "Code",
      "FullName",
      "BankAccount",
      "DailySalary",
      "CompletedDays",
      "LateCount",
      "LateMinutes",
      "GrossEarnings",
      "AttendanceDeductions",
      "BonusAndOtherAdjustments",
      "NetTakeHomePay",
    ];
    const rows = data.summaries.map((s) =>
      [
        sanitizeCsvCell(s.code),
        sanitizeCsvCell(s.fullName),
        sanitizeCsvCell(s.bankAccount || ""),
        s.dailySalary,
        s.completedDays,
        s.lateArrivalCount,
        s.totalLateMinutes,
        s.grossEarnings,
        s.totalLateDeductions,
        s.adjustmentsTotal ?? 0,
        s.netEarnings,
      ].join(",")
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `airapay-payroll-${data.monthStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFinalize = async () => {
    setFinalizing(true);
    try {
      await payrollService.finalizePeriod(year, month);
      setConfirmOpen(false);
      showToast(t.payroll.finalizedSuccess, "success");
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setFinalizing(false);
    }
  };

  const monthNames = isId ? MONTH_NAMES_ID : MONTH_NAMES_EN;
  const periodLabel = `${monthNames[month - 1] ?? month} ${year}`;

  const handleDownloadSlipPdf = async (item: PayrollSummaryItem) => {
    if (!data) return;
    try {
      const { downloadEmployeePayslipPdf } = await import("@/lib/payslipPdf");
      const filename = downloadEmployeePayslipPdf(item, {
        organizationName: orgProfile?.name || "AiraPay",
        locationLabel: orgProfile?.locationLabel,
        periodLabel,
        monthStr: data.monthStr,
        isFinalized: data.isFinalized,
        locale,
      });
      showToast(
        isId ? `Slip PDF berhasil diunduh (${filename})` : `Payslip PDF saved (${filename})`,
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    }
  };

  const handleDownloadAllSlipsPdf = async () => {
    if (!data?.summaries.length) return;
    try {
      const { downloadAllPayslipsPdf } = await import("@/lib/payslipPdf");
      const filename = downloadAllPayslipsPdf(data.summaries, {
        organizationName: orgProfile?.name || "AiraPay",
        locationLabel: orgProfile?.locationLabel,
        periodLabel,
        monthStr: data.monthStr,
        isFinalized: data.isFinalized,
        locale,
      });
      showToast(
        isId
          ? `${data.summaries.length} slip gaji digabungkan ke ${filename}`
          : `Exported ${data.summaries.length} payslips to ${filename}`,
        "success"
      );
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            className="hig-input w-40 font-medium"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {monthNames.map((label, idx) => (
              <option key={label} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={2000}
            max={2100}
            className="hig-input w-24 tabular-nums font-medium"
            value={yearInput}
            onChange={(e) => {
              const raw = e.target.value;
              setYearInput(raw);
              const parsed = Number(raw);
              if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
                setYear(parsed);
              }
            }}
            onBlur={() => setYearInput(String(year))}
          />
          {data && (
            <Badge tone={data.isFinalized ? "green" : "blue"}>
              {data.isFinalized
                ? isId
                  ? "Final"
                  : "Finalized"
                : isId
                ? "Draft"
                : "Draft"}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            onClick={handleDownloadAllSlipsPdf}
            disabled={!data?.summaries.length}
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>{isId ? "Semua Slip PDF" : "All Payslips PDF"}</span>
          </Button>
          <Button
            variant="secondary"
            onClick={exportCsv}
            disabled={!data?.summaries.length}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isId ? "Export CSV Bank" : t.payroll.exportCsv}</span>
          </Button>
          {!data?.isFinalized && (
            <Button
              variant="primary"
              onClick={() => setConfirmOpen(true)}
              disabled={!data?.summaries.length || loading}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t.payroll.finalizeButton}</span>
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-muted">
            {isId ? "Total Gaji Pokok" : t.payroll.grossTotal}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight mt-1.5 text-ink">
            {formatIdr(totals.gross)}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-muted">
            {isId ? "Potongan Absensi" : t.payroll.deductionTotal}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-danger mt-1.5">
            {totals.deductions > 0 ? `-${formatIdr(totals.deductions)}` : formatIdr(0)}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-muted">
            {isId ? "Bonus & Penyesuaian" : "Bonuses & Adjustments"}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-accent mt-1.5">
            {totals.bonusNet > 0
              ? `+${formatIdr(totals.bonusNet)}`
              : totals.bonusNet < 0
              ? `-${formatIdr(Math.abs(totals.bonusNet))}`
              : formatIdr(0)}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-muted">
            {isId ? "Total Bersih (Take Home Pay)" : "Net Take-Home Pay"}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-success mt-1.5">
            {formatIdr(totals.net)}
          </div>
        </Card>
      </div>

      {/* Airy Payroll Table */}
      <Card padding="none">
        {loading && !data ? (
          <EmptyState title={t.app.loading} />
        ) : !data?.summaries.length ? (
          <EmptyState title={t.app.noData} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{isId ? "Karyawan" : t.dashboard.employee}</TableHead>
                <TableHead className="text-right">{isId ? "Gaji Pokok" : "Base Pay"}</TableHead>
                <TableHead className="text-right">{isId ? "Pot. Absensi" : "Deductions"}</TableHead>
                <TableHead>{isId ? "Bonus / THR / Potongan Lain" : "Bonus / Other"}</TableHead>
                <TableHead className="text-right">{isId ? "Total Bersih" : "Net Pay"}</TableHead>
                <TableHead className="text-right">{t.app.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.summaries.map((s) => {
                const empAdjs = s.adjustments ?? [];
                return (
                  <TableRow key={s.employeeId}>
                    <TableCell>
                      <div className="font-semibold text-ink">{s.fullName}</div>
                      <div className="text-[11.5px] text-muted tabular-nums mt-0.5">
                        {s.completedDays} {isId ? "hari hadir" : "days present"} ·{" "}
                        {s.bankAccount || s.code}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <div className="font-medium">{formatIdr(s.grossEarnings)}</div>
                      <div className="text-[11px] text-muted">
                        {formatIdr(s.dailySalary)}/{isId ? "hari" : "day"}
                      </div>
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums font-medium ${
                        s.totalLateDeductions > 0 ? "text-danger" : "text-subtle"
                      }`}
                    >
                      {s.totalLateDeductions > 0
                        ? `-${formatIdr(s.totalLateDeductions)}`
                        : formatIdr(0)}
                    </TableCell>
                    <TableCell>
                      {empAdjs.length === 0 ? (
                        <span className="text-[12px] text-subtle">
                          {isId ? "Belum ada tambahan" : "No adjustments"}
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {empAdjs.map((adj) => (
                            <Badge key={adj.id} tone={adj.amount >= 0 ? "green" : "orange"}>
                              {adj.amount >= 0
                                ? `+${formatIdr(adj.amount)}`
                                : `-${formatIdr(Math.abs(adj.amount))}`}{" "}
                              · {adj.reason}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-semibold text-ink">
                      {formatIdr(s.netEarnings)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openCompensationSheet(s, data.isFinalized ? "salary" : "bonus")}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>{isId ? "Atur Gaji & Bonus" : "Pay & Bonus"}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => setSlipTargetId(s.employeeId)}
                        >
                          <FileText className="w-3 h-3" />
                          <span>{isId ? "Slip PDF" : "Payslip"}</span>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      {/* Unified Salary, Bank & Bonus Sheet */}
      <Sheet
        open={Boolean(adjTarget)}
        onClose={() => setAdjTargetId(null)}
        title={isId ? "Kompensasi & Bonus" : "Pay & Bonus"}
        subtitle={adjTarget ? `${adjTarget.fullName} · ${periodLabel}` : undefined}
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setAdjTargetId(null)}>
              {t.app.close}
            </Button>
            {compTab === "salary" ? (
              <Button
                type="submit"
                form="salary-bank-form"
                variant="primary"
                loading={savingSalary}
              >
                {isId ? "Simpan Gaji & Rekening" : "Save Salary & Bank"}
              </Button>
            ) : (
              !data?.isFinalized && (
                <Button
                  type="submit"
                  form="add-adjustment-form"
                  variant="primary"
                  loading={savingAdj}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isId ? "Tambah Item" : "Add Item"}</span>
                </Button>
              )
            )}
          </div>
        }
      >
        {adjTarget && (
          <div className="space-y-4">
            {/* Compact Compensation Context Strip */}
            <div className="grid grid-cols-3 gap-2.5 rounded-xl bg-surface-alt border border-separator px-3.5 py-3">
              <div>
                <div className="text-[11px] text-muted">
                  {isId ? "Gaji Harian" : "Daily Rate"}
                </div>
                <div className="text-[13.5px] font-semibold tabular-nums text-ink mt-0.5">
                  {formatIdr(adjTarget.dailySalary)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">
                  {isId ? "Kehadiran" : "Attendance"}
                </div>
                <div className="text-[13.5px] font-semibold tabular-nums text-ink mt-0.5">
                  {adjTarget.completedDays} {isId ? "hari" : "days"}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-muted">
                  {isId ? "Total Bersih" : "Net Pay"}
                </div>
                <div className="text-[13.5px] font-semibold tabular-nums text-success mt-0.5">
                  {formatIdr(adjTarget.netEarnings)}
                </div>
              </div>
            </div>

            <SegmentedControl
              size="sm"
              value={compTab}
              onChange={setCompTab}
              options={[
                {
                  value: "bonus",
                  label: isId ? "Bonus & Potongan" : "Bonus & Deductions",
                },
                {
                  value: "salary",
                  label: isId ? "Gaji Pokok & Rekening" : "Base Salary & Bank",
                },
              ]}
            />

            {compTab === "salary" ? (
              <form id="salary-bank-form" onSubmit={saveSalaryAndBank} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium mb-1.5">
                      {isId ? "Skema Gaji" : "Pay Scheme"}
                    </label>
                    <select
                      className="hig-input"
                      value={salaryScheme}
                      onChange={(e) => {
                        const next = e.target.value as "HOURLY" | "DAILY" | "MONTHLY";
                        setSalaryScheme(next);
                        const baseDaily = adjTarget.dailySalary || 0;
                        if (next === "HOURLY") {
                          const existingHourly =
                            adjTarget.hourlyRate && adjTarget.hourlyRate > 0
                              ? adjTarget.hourlyRate
                              : Math.round(baseDaily / 8);
                          setSalaryAmount(String(existingHourly || 100000));
                        } else if (next === "MONTHLY") {
                          setSalaryAmount(String(baseDaily * 22));
                        } else {
                          setSalaryAmount(String(baseDaily));
                        }
                      }}
                    >
                      <option value="HOURLY">{isId ? "Per Jam (Hourly)" : "Hourly"}</option>
                      <option value="DAILY">{isId ? "Harian" : "Daily"}</option>
                      <option value="MONTHLY">{isId ? "Bulanan (÷ 22 hari)" : "Monthly (÷ 22d)"}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium mb-1.5">
                      {salaryScheme === "HOURLY"
                        ? isId
                          ? "Tarif Per Jam (IDR)"
                          : "Hourly Rate (IDR)"
                        : isId
                        ? "Nominal Gaji (IDR)"
                        : "Salary Amount (IDR)"}
                    </label>
                    <input
                      className="hig-input tabular-nums"
                      type="number"
                      min={1000}
                      step={1}
                      value={salaryAmount}
                      onChange={(e) => setSalaryAmount(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {salaryScheme === "HOURLY" && (() => {
                  const hr = parseInt(salaryAmount.replace(/[^0-9]/g, ""), 10) || 0;
                  if (hr <= 0) return null;
                  const perMin = Math.round(hr / 60);
                  let shiftHours = 8;
                  if (adjTarget.shift?.startTime && adjTarget.shift?.endTime) {
                    const [sh, sm] = adjTarget.shift.startTime.split(":").map(Number);
                    const [eh, em] = adjTarget.shift.endTime.split(":").map(Number);
                    const sMin = sh * 60 + sm;
                    const eMin = eh * 60 + em;
                    const mins =
                      adjTarget.shift.isOvernight || eMin <= sMin
                        ? 1440 - sMin + eMin
                        : eMin - sMin;
                    if (mins > 0) shiftHours = Math.round((mins / 60) * 10) / 10;
                  }
                  const shiftGross = Math.round(hr * shiftHours);
                  return (
                    <div className="rounded-xl bg-surface-alt border border-separator px-3.5 py-2.5 text-[12px] text-muted tabular-nums space-y-1">
                      <div>
                        {isId ? "Gaji 1 shift" : "Per-shift gross"} ({shiftHours}{" "}
                        {isId ? "jam" : "hrs"}):{" "}
                        <strong className="text-ink font-semibold">{formatIdr(shiftGross)}</strong>
                      </div>
                      <div>
                        {isId ? "Potongan telat (÷ 60 menit):" : "Prorated late penalty (÷ 60 min):"}{" "}
                        <strong className="text-ink font-semibold">
                          {formatIdr(perMin)} / {isId ? "menit" : "min"}
                        </strong>
                      </div>
                    </div>
                  );
                })()}

                <div>
                  <label className="block text-[12px] font-medium mb-1.5">
                    {isId ? "Rekening Transfer" : "Bank Account"}
                  </label>
                  <input
                    className="hig-input"
                    value={bankAccountInput}
                    onChange={(e) => setBankAccountInput(e.target.value)}
                    placeholder="BCA 1234567890"
                  />
                </div>
              </form>
            ) : data?.isFinalized ? (
              <p className="text-[12.5px] text-muted py-2">
                {isId
                  ? "Periode ini sudah final. Bonus dan potongan tidak dapat diubah."
                  : "This period is finalized. Bonuses and deductions are locked."}
              </p>
            ) : (
              <>
                <form id="add-adjustment-form" onSubmit={addAdjustment} className="space-y-3">
                  <div>
                    <label className="block text-[12px] font-medium mb-1.5">
                      {isId ? "Jenis Penyesuaian" : "Adjustment Type"}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjKind("bonus")}
                        className={`h-9 rounded-[10px] border text-[12.5px] font-medium transition-colors cursor-pointer ${
                          adjKind === "bonus"
                            ? "bg-success-tint border-success text-success"
                            : "bg-surface border-line text-muted hover:text-ink"
                        }`}
                      >
                        {isId ? "+ Bonus / THR" : "+ Bonus / Allowance"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdjKind("deduction")}
                        className={`h-9 rounded-[10px] border text-[12.5px] font-medium transition-colors cursor-pointer ${
                          adjKind === "deduction"
                            ? "bg-warning-tint border-warning text-warning"
                            : "bg-surface border-line text-muted hover:text-ink"
                        }`}
                      >
                        {isId ? "- Kasbon / Potongan" : "- Advance / Deduction"}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium mb-1.5">
                        {isId ? "Keterangan" : "Description"}
                      </label>
                      <input
                        className="hig-input"
                        value={adjLabel}
                        onChange={(e) => setAdjLabel(e.target.value)}
                        placeholder={
                          adjKind === "bonus"
                            ? isId
                              ? "Contoh: Bonus Target"
                              : "e.g. Sales Bonus"
                            : isId
                            ? "Contoh: Kasbon Minggu 2"
                            : "e.g. Cash Advance"
                        }
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium mb-1.5">
                        {isId ? "Nominal (IDR)" : "Amount (IDR)"}
                      </label>
                      <input
                        className="hig-input tabular-nums"
                        type="number"
                        min={1000}
                        step={1}
                        value={adjAmount}
                        onChange={(e) => setAdjAmount(e.target.value)}
                        placeholder="100000"
                        required
                      />
                    </div>
                  </div>
                </form>

                <div className="pt-3 border-t border-separator space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                    {isId ? "Item Bulan Ini" : "Items This Month"}
                  </div>
                  {(adjTarget.adjustments ?? []).length === 0 ? (
                    <div className="text-[12.5px] text-muted py-1">
                      {isId
                        ? "Belum ada bonus atau potongan tambahan."
                        : "No bonuses or deductions added yet."}
                    </div>
                  ) : (
                    (adjTarget.adjustments ?? []).map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-alt border border-separator"
                      >
                        <div className="text-[13px] font-medium">{item.reason}</div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[13px] font-semibold tabular-nums ${
                              item.amount >= 0 ? "text-success" : "text-warning"
                            }`}
                          >
                            {item.amount >= 0
                              ? `+${formatIdr(item.amount)}`
                              : `-${formatIdr(Math.abs(item.amount))}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => void removeAdjustment(item.id)}
                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-danger-tint transition-colors"
                            aria-label={t.app.delete}
                            title={t.app.delete}
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </Sheet>

      {/* Payslip Preview Sheet */}
      <Sheet
        open={Boolean(slipTarget)}
        onClose={() => setSlipTargetId(null)}
        title={isId ? "Pratinjau Slip Gaji (A4 PDF)" : "Employee Payslip Preview (A4 PDF)"}
        subtitle={periodLabel}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSlipTargetId(null)}>
              {t.app.close}
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              <span>{isId ? "Cetak" : "Print"}</span>
            </Button>
            {slipTarget && (
              <Button variant="primary" onClick={() => handleDownloadSlipPdf(slipTarget)}>
                <FileDown className="w-3.5 h-3.5" />
                <span>{isId ? "Unduh PDF" : "Download PDF"}</span>
              </Button>
            )}
          </>
        }
      >
        {slipTarget && (
          <div className="airapay-print-slip rounded-2xl bg-white text-[#1D1D1F] border border-black/10 p-6 shadow-sm space-y-5">
            {/* White-paper branded header */}
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-black/10">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#0062C4] text-white flex items-center justify-center shrink-0">
                  <Shield className="w-4 h-4 stroke-[2.2]" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-[15px] font-bold tracking-tight text-[#1D1D1F]">
                    {orgProfile?.displayName || orgProfile?.name || "AiraPay"}
                  </div>
                  <div className="text-[11px] text-[#59595E]">
                    {isId ? "Slip Gaji Resmi · AiraPay" : "Official Payslip · AiraPay"}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[12px] font-semibold text-[#1D1D1F]">{periodLabel}</div>
                <div className="mt-1 inline-block">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight whitespace-nowrap ${
                      data?.isFinalized
                        ? "bg-[#E8F5EC] text-[#167934]"
                        : "bg-[#E8F2FC] text-[#0062C4]"
                    }`}
                  >
                    {data?.isFinalized ? t.payroll.statusFinalized : t.payroll.statusLive}
                  </span>
                </div>
              </div>
            </div>

            {/* Employee details strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-[#F5F5F7] p-3.5 text-[12px]">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E73]">
                  {isId ? "Karyawan" : "Employee"}
                </div>
                <div className="text-[14px] font-semibold text-[#1D1D1F] mt-0.5">
                  {slipTarget.fullName}
                </div>
                <div className="text-[#6E6E73] tabular-nums mt-0.5">
                  {slipTarget.code} · {slipTarget.completedDays}{" "}
                  {isId ? "hari hadir" : "days present"} ({formatIdr(slipTarget.dailySalary)}/
                  {isId ? "hari" : "day"})
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E73]">
                  {isId ? "Rekening Transfer" : "Bank Account"}
                </div>
                <div className="text-[13px] font-semibold text-[#1D1D1F] tabular-nums mt-0.5">
                  {slipTarget.bankAccount || (isId ? "Belum diatur" : "Not configured")}
                </div>
                <div className="text-[#6E6E73] tabular-nums mt-0.5">
                  Ref: SLIP-{data?.monthStr}-{slipTarget.code}
                </div>
              </div>
            </div>

            {/* Line items */}
            <div className="space-y-2.5 text-[13px]">
              <div className="flex justify-between">
                <span className="text-[#48484A]">
                  {isId ? "Gaji Pokok Kehadiran" : "Base Attendance Earnings"}
                </span>
                <span className="font-semibold tabular-nums text-[#1D1D1F]">
                  {formatIdr(slipTarget.grossEarnings)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#48484A]">
                  {isId
                    ? `Potongan Absensi (${slipTarget.lateArrivalCount}x telat · ${formatDurationMinutes(slipTarget.totalLateMinutes, "id")})`
                    : `Attendance Deductions (${slipTarget.lateArrivalCount} late · ${formatDurationMinutes(slipTarget.totalLateMinutes, "en")})`}
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    slipTarget.totalLateDeductions > 0 ? "text-[#C5221F]" : "text-[#59595E]"
                  }`}
                >
                  {slipTarget.totalLateDeductions > 0
                    ? `-${formatIdr(slipTarget.totalLateDeductions)}`
                    : formatIdr(0)}
                </span>
              </div>

              {(slipTarget.adjustments ?? []).map((adj) => (
                <div key={adj.id} className="flex justify-between">
                  <span className="text-[#48484A]">{adj.reason}</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      adj.amount >= 0 ? "text-[#167934]" : "text-[#A65100]"
                    }`}
                  >
                    {adj.amount >= 0
                      ? `+${formatIdr(adj.amount)}`
                      : `-${formatIdr(Math.abs(adj.amount))}`}
                  </span>
                </div>
              ))}
            </div>

            {/* Net total banner */}
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-3.5 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#065F46]">
                {isId ? "Total Gaji Diterima" : "Net Take-Home Pay"}
              </span>
              <span className="text-[19px] font-bold tabular-nums text-[#047857]">
                {formatIdr(slipTarget.netEarnings)}
              </span>
            </div>
          </div>
        )}
      </Sheet>

      {/* Finalize Period Confirmation Sheet */}
      <Sheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={t.payroll.finalizeTitle}
        subtitle={periodLabel}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button variant="primary" loading={finalizing} onClick={handleFinalize}>
              {t.app.confirm}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted leading-relaxed">
          {t.payroll.finalizeDesc}
        </p>
      </Sheet>
    </div>
  );
}
