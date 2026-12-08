import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileDown, FileText, Lock, Plus, Printer, Shield, Trash2 } from "lucide-react";
import type { OrganizationInfo, PayrollResponse, PayrollSummaryItem } from "@/domain/models";
import { organizationService, payrollService } from "@/services";
import { downloadAllPayslipsPdf, downloadEmployeePayslipPdf } from "@/lib/payslipPdf";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatIdr } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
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

  // Bonus / Other Deduction Sheet state (persisted in Supabase Postgres!)
  const [adjTargetId, setAdjTargetId] = useState<string | null>(null);
  const [adjKind, setAdjKind] = useState<"bonus" | "deduction">("bonus");
  const [adjLabel, setAdjLabel] = useState("");
  const [adjAmount, setAdjAmount] = useState("");
  const [savingAdj, setSavingAdj] = useState(false);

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
      showToast(isId ? "Tambahan gaji disimpan ke database." : "Payroll adjustment saved.", "success");
      await load();
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSavingAdj(false);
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

  const handleDownloadSlipPdf = (item: PayrollSummaryItem) => {
    if (!data) return;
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
  };

  const handleDownloadAllSlipsPdf = () => {
    if (!data?.summaries.length) return;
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
                ? t.payroll.statusFinalized
                : isId
                ? "Live Preview · Otomatis"
                : "Live Preview · Auto"}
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
          <div className="text-[12px] font-medium text-[var(--hig-text-secondary)]">
            {isId ? "Total Gaji Pokok" : t.payroll.grossTotal}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight mt-1.5 text-[var(--hig-text)]">
            {formatIdr(totals.gross)}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-[var(--hig-text-secondary)]">
            {isId ? "Potongan Absensi" : t.payroll.deductionTotal}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-[var(--hig-red)] mt-1.5">
            {totals.deductions > 0 ? `-${formatIdr(totals.deductions)}` : formatIdr(0)}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-[var(--hig-text-secondary)]">
            {isId ? "Tambahan / Bonus / THR" : "Bonuses & Adjustments"}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-[var(--hig-accent)] mt-1.5">
            {totals.bonusNet > 0
              ? `+${formatIdr(totals.bonusNet)}`
              : totals.bonusNet < 0
              ? `-${formatIdr(Math.abs(totals.bonusNet))}`
              : formatIdr(0)}
          </div>
          <div className="text-[11px] text-[var(--hig-text-tertiary)] mt-1">
            {isId
              ? "Fleksibel di luar absensi (owner bebas atur)"
              : "Flexible owner-defined adjustments"}
          </div>
        </Card>

        <Card padding="sm" className="p-4">
          <div className="text-[12px] font-medium text-[var(--hig-text-secondary)]">
            {isId ? "Total Bersih (Take Home Pay)" : "Net Take-Home Pay"}
          </div>
          <div className="text-[22px] font-semibold tabular-nums tracking-tight text-[var(--hig-green)] mt-1.5">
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
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--hig-separator)] text-[11px] font-semibold uppercase tracking-wider text-[var(--hig-text-tertiary)]">
                  <th className="py-3 px-5">{isId ? "Karyawan" : t.dashboard.employee}</th>
                  <th className="py-3 px-4 text-right">{isId ? "Gaji Pokok" : "Base Pay"}</th>
                  <th className="py-3 px-4 text-right">{isId ? "Pot. Absensi" : "Deductions"}</th>
                  <th className="py-3 px-4">
                    {isId ? "Bonus / THR / Potongan Lain" : "Bonus / Other"}
                  </th>
                  <th className="py-3 px-4 text-right">{isId ? "Total Bersih" : "Net Pay"}</th>
                  <th className="py-3 px-5 text-right">{t.app.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hig-separator)] text-[13px]">
                {data.summaries.map((s) => {
                  const empAdjs = s.adjustments ?? [];

                  return (
                    <tr
                      key={s.employeeId}
                      className="hover:bg-[var(--hig-surface-alt)] transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-[var(--hig-text)]">{s.fullName}</div>
                        <div className="text-[11.5px] text-[var(--hig-text-secondary)] tabular-nums mt-0.5">
                          {s.completedDays} {isId ? "hari hadir" : "days present"} ·{" "}
                          {s.bankAccount || s.code}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right tabular-nums font-medium">
                        {formatIdr(s.grossEarnings)}
                      </td>

                      <td
                        className={`py-3.5 px-4 text-right tabular-nums font-medium ${
                          s.totalLateDeductions > 0
                            ? "text-[var(--hig-red)]"
                            : "text-[var(--hig-text-tertiary)]"
                        }`}
                      >
                        {s.totalLateDeductions > 0
                          ? `-${formatIdr(s.totalLateDeductions)}`
                          : formatIdr(0)}
                      </td>

                      <td className="py-3.5 px-4">
                        {empAdjs.length === 0 ? (
                          <span className="text-[12px] text-[var(--hig-text-tertiary)]">
                            {isId ? "Belum ada tambahan" : "No adjustments"}
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {empAdjs.map((adj) => (
                              <Badge
                                key={adj.id}
                                tone={adj.amount >= 0 ? "green" : "orange"}
                              >
                                {adj.amount >= 0
                                  ? `+${formatIdr(adj.amount)}`
                                  : `-${formatIdr(Math.abs(adj.amount))}`}{" "}
                                · {adj.reason}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right tabular-nums font-semibold text-[var(--hig-text)]">
                        {formatIdr(s.netEarnings)}
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!data.isFinalized && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setAdjTargetId(s.employeeId);
                                setAdjKind("bonus");
                                setAdjLabel("");
                                setAdjAmount("");
                              }}
                            >
                              <Plus className="w-3 h-3" />
                              <span>{isId ? "Bonus / Potongan" : "Adjust"}</span>
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => setSlipTargetId(s.employeeId)}
                          >
                            <FileText className="w-3 h-3" />
                            <span>{isId ? "Slip PDF" : "Payslip"}</span>
                          </Button>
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

      {/* Bonus / Other Deduction Sheet (DB-Persisted) */}
      <Sheet
        open={Boolean(adjTarget)}
        onClose={() => setAdjTargetId(null)}
        title={isId ? "Tambah Bonus / Potongan Lain" : "Add Bonus or Other Deduction"}
        subtitle={adjTarget ? `${adjTarget.fullName} · ${periodLabel}` : undefined}
        footer={
          <Button variant="secondary" onClick={() => setAdjTargetId(null)}>
            {t.app.close}
          </Button>
        }
      >
        {adjTarget && (
          <div className="space-y-4">
            <form onSubmit={addAdjustment} className="space-y-3">
              <SegmentedControl
                size="sm"
                value={adjKind}
                onChange={setAdjKind}
                options={[
                  {
                    value: "bonus",
                    label: isId ? "Bonus / THR (+)" : "Bonus / Allowance (+)",
                  },
                  {
                    value: "deduction",
                    label: isId ? "Kasbon / Potongan (-)" : "Advance / Deduction (-)",
                  },
                ]}
              />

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
                          ? "Contoh: Bonus Target / THR"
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
                    step={500}
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    placeholder="100000"
                    required
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" loading={savingAdj}>
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isId ? "Tambahkan" : "Add Item"}</span>
                </Button>
              </div>
            </form>

            {(adjTarget.adjustments ?? []).length > 0 && (
              <div className="pt-3 border-t border-[var(--hig-separator)] space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--hig-text-tertiary)]">
                  {isId ? "Item Aktif Bulan Ini" : "Active Adjustments"}
                </div>
                {(adjTarget.adjustments ?? []).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]"
                  >
                    <div className="text-[13px] font-medium">{item.reason}</div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[13px] font-semibold tabular-nums ${
                          item.amount >= 0 ? "text-[var(--hig-green)]" : "text-[var(--hig-orange)]"
                        }`}
                      >
                        {item.amount >= 0
                          ? `+${formatIdr(item.amount)}`
                          : `-${formatIdr(Math.abs(item.amount))}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => void removeAdjustment(item.id)}
                        className="p-1 rounded-md text-[var(--hig-text-tertiary)] hover:text-[var(--hig-red)]"
                        title={t.app.delete}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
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
                <div className="w-9 h-9 rounded-xl bg-[#0071E3] text-white flex items-center justify-center shrink-0">
                  <Shield className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div>
                  <div className="text-[15px] font-bold tracking-tight text-[#1D1D1F]">
                    {orgProfile?.displayName || orgProfile?.name || "AiraPay"}
                  </div>
                  <div className="text-[11px] text-[#6E6E73]">
                    {isId ? "Slip Gaji Resmi · AiraPay" : "Official Payslip · AiraPay"}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[12px] font-semibold text-[#1D1D1F]">{periodLabel}</div>
                <div className="mt-1 inline-block">
                  <Badge tone={data?.isFinalized ? "green" : "blue"}>
                    {data?.isFinalized ? t.payroll.statusFinalized : t.payroll.statusLive}
                  </Badge>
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
                    ? `Potongan Absensi (${slipTarget.lateArrivalCount}x telat · ${slipTarget.totalLateMinutes}m)`
                    : `Attendance Deductions (${slipTarget.lateArrivalCount} late · ${slipTarget.totalLateMinutes}m)`}
                </span>
                <span className="font-semibold tabular-nums text-[#DC2626]">
                  -{formatIdr(slipTarget.totalLateDeductions)}
                </span>
              </div>

              {(slipTarget.adjustments ?? []).map((adj) => (
                <div key={adj.id} className="flex justify-between">
                  <span className="text-[#48484A]">{adj.reason}</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      adj.amount >= 0 ? "text-[#16A34A]" : "text-[#D97706]"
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
                {isId ? "Total Diterima (Take Home Pay)" : "Net Take-Home Pay"}
              </span>
              <span className="text-[19px] font-bold tabular-nums text-[#059669]">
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
        <p className="text-[13px] text-[var(--hig-text-secondary)] leading-relaxed">
          {t.payroll.finalizeDesc}
        </p>
      </Sheet>
    </div>
  );
}
