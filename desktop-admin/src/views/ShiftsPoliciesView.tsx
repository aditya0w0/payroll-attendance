import React, { useCallback, useEffect, useState } from "react";
import { Clock, Pencil, Plus, Trash2, Users } from "lucide-react";
import type {
  DeductionMode,
  DeductionPolicyItem,
  HourlyRounding,
  ShiftItem,
} from "@/domain/models";
import { shiftPolicyService } from "@/services";
import { DomainError } from "@/core/errors";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatIdr } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { Badge } from "@/components/hig/Badge";
import { Sheet } from "@/components/hig/Sheet";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";
import { EmptyState, ErrorBanner } from "@/components/hig/EmptyState";
import { ConfirmSheet } from "@/components/hig/ConfirmSheet";

const WEEK_DAYS: { code: number; idLabel: string; enLabel: string }[] = [
  { code: 1, idLabel: "Sen", enLabel: "Mon" },
  { code: 2, idLabel: "Sel", enLabel: "Tue" },
  { code: 3, idLabel: "Rab", enLabel: "Wed" },
  { code: 4, idLabel: "Kam", enLabel: "Thu" },
  { code: 5, idLabel: "Jum", enLabel: "Fri" },
  { code: 6, idLabel: "Sab", enLabel: "Sat" },
  { code: 0, idLabel: "Min", enLabel: "Sun" },
];

function parseApplicableDays(raw: string): Set<number> {
  const result = new Set<number>();
  for (const part of raw.split(",")) {
    const n = parseInt(part.trim(), 10);
    if (!Number.isNaN(n) && n >= 0 && n <= 6) {
      result.add(n);
    }
  }
  return result;
}

function serializeApplicableDays(days: Set<number>): string {
  const ordered = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.has(d));
  return ordered.join(",");
}

export function ShiftsPoliciesView({ refreshSignal }: { refreshSignal: number }) {
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [tab, setTab] = useState<"shifts" | "policies">("shifts");
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [policies, setPolicies] = useState<DeductionPolicyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: "shift" | "policy";
    id: string;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Interactive deduction simulator state
  const [simRate, setSimRate] = useState("500");
  const [simGrace, setSimGrace] = useState("10");
  const [simLateMinutes, setSimLateMinutes] = useState(25);
  const [simInitialized, setSimInitialized] = useState(false);

  // Shift modal state
  const [shiftSheetOpen, setShiftSheetOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<ShiftItem | null>(null);
  const [shiftName, setShiftName] = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [isOvernight, setIsOvernight] = useState(false);
  const [graceMinutes, setGraceMinutes] = useState("10");
  const [applicableDays, setApplicableDays] = useState("1,2,3,4,5");
  const [deductionPolicyId, setDeductionPolicyId] = useState("");

  // Policy modal state
  const [policySheetOpen, setPolicySheetOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<DeductionPolicyItem | null>(null);
  const [policyName, setPolicyName] = useState("");
  const [policyMode, setPolicyMode] = useState<DeductionMode>("PER_MINUTE");
  const [policyRate, setPolicyRate] = useState("500");
  const [policyRounding, setPolicyRounding] = useState<HourlyRounding>("EXACT");
  const [policyGrace, setPolicyGrace] = useState("10");
  const [policyMaxPct, setPolicyMaxPct] = useState("100");
  const [policyEarlyOut, setPolicyEarlyOut] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, p] = await Promise.all([
        shiftPolicyService.listShifts(),
        shiftPolicyService.listPolicies(),
      ]);
      setShifts(s);
      setPolicies(p);
      setDeductionPolicyId((prev) => prev || p[0]?.id || "");
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!simInitialized && policies.length > 0) {
      const first = policies[0];
      const perMinRate =
        first.mode === "PER_HOUR" ? Math.round(first.rate / 60) : first.rate;
      setSimRate(String(perMinRate));
      setSimGrace(String(first.gracePeriodMinutes));
      setSimInitialized(true);
    }
  }, [policies, simInitialized]);

  const toggleShiftDay = (code: number) => {
    const set = parseApplicableDays(applicableDays);
    if (set.has(code)) {
      if (set.size > 1) set.delete(code);
    } else {
      set.add(code);
    }
    setApplicableDays(serializeApplicableDays(set));
  };

  const openNewShift = () => {
    setEditingShift(null);
    setShiftName("");
    setStartTime("08:00");
    setEndTime("17:00");
    setIsOvernight(false);
    setGraceMinutes("10");
    setApplicableDays("1,2,3,4,5");
    setDeductionPolicyId(policies[0]?.id ?? "");
    setShiftSheetOpen(true);
  };

  const openEditShift = (s: ShiftItem) => {
    setEditingShift(s);
    setShiftName(s.name);
    setStartTime(s.startTime);
    setEndTime(s.endTime);
    setIsOvernight(s.isOvernight);
    setGraceMinutes(String(s.gracePeriodMinutes));
    setApplicableDays(s.applicableDays);
    setDeductionPolicyId(s.deductionPolicyId);
    setShiftSheetOpen(true);
  };

  const saveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        name: shiftName.trim(),
        startTime,
        endTime,
        isOvernight,
        gracePeriodMinutes: parseInt(graceMinutes, 10) || 0,
        applicableDays: applicableDays.trim() || "1,2,3,4,5",
        deductionPolicyId,
      };
      if (editingShift) {
        await shiftPolicyService.updateShift({ ...payload, id: editingShift.id });
      } else {
        await shiftPolicyService.createShift(payload);
      }
      setShiftSheetOpen(false);
      await load();
      showToast(t.app.save, "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === "shift") {
        await shiftPolicyService.deleteShift(deleteTarget.id);
      } else {
        await shiftPolicyService.deletePolicy(deleteTarget.id);
      }
      setDeleteTarget(null);
      await load();
      showToast(isId ? "Berhasil dihapus." : "Deleted successfully.", "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setDeleting(false);
    }
  };

  const openNewPolicy = () => {
    setEditingPolicy(null);
    setPolicyName("");
    setPolicyMode("PER_MINUTE");
    setPolicyRate("500");
    setPolicyRounding("EXACT");
    setPolicyGrace("10");
    setPolicyMaxPct("100");
    setPolicyEarlyOut(true);
    setPolicySheetOpen(true);
  };

  const openEditPolicy = (p: DeductionPolicyItem) => {
    setEditingPolicy(p);
    setPolicyName(p.name);
    setPolicyMode(p.mode);
    setPolicyRate(String(p.rate));
    setPolicyRounding(p.hourlyRounding);
    setPolicyGrace(String(p.gracePeriodMinutes));
    setPolicyMaxPct(String(p.maxDeductionPercent));
    setPolicyEarlyOut(p.enableEarlyCheckOutDeduction ?? true);
    setPolicySheetOpen(true);
  };

  const savePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        name: policyName.trim(),
        mode: policyMode,
        rate: parseInt(policyRate, 10) || 0,
        hourlyRounding: policyRounding,
        gracePeriodMinutes: parseInt(policyGrace, 10) || 0,
        maxDeductionPercent: parseInt(policyMaxPct, 10) || 100,
        enableEarlyCheckOutDeduction: policyEarlyOut,
      };
      if (editingPolicy) {
        await shiftPolicyService.updatePolicy({ ...payload, id: editingPolicy.id });
      } else {
        await shiftPolicyService.createPolicy(payload);
      }
      setPolicySheetOpen(false);
      await load();
      showToast(t.app.save, "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedDaysSet = parseApplicableDays(applicableDays);
  const parsedSimRate = Math.max(0, parseInt(simRate, 10) || 0);
  const parsedSimGrace = Math.max(0, parseInt(simGrace, 10) || 0);
  const billableLate = Math.max(0, simLateMinutes - parsedSimGrace);
  const simulatedDeduction = billableLate * parsedSimRate;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: "shifts", label: isId ? "Jadwal Shift" : t.shifts.tabShifts },
            { value: "policies", label: isId ? "Aturan Potongan" : t.shifts.tabPolicies },
          ]}
        />
        <Button
          variant="primary"
          onClick={tab === "shifts" ? openNewShift : openNewPolicy}
        >
          <Plus className="w-4 h-4" />
          <span>
            {tab === "shifts"
              ? isId
                ? "Shift Baru"
                : t.shifts.addShift
              : isId
              ? "Aturan Baru"
              : t.shifts.addPolicy}
          </span>
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} retryLabel={t.app.retry} />}

      {tab === "shifts" ? (
        loading && shifts.length === 0 ? (
          <Card>
            <EmptyState title={t.app.loading} />
          </Card>
        ) : shifts.length === 0 ? (
          <Card>
            <EmptyState title={t.app.noData} />
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {shifts.map((s) => {
              const activeDays = parseApplicableDays(s.applicableDays);
              const empCount = s._count?.employees ?? 0;
              const rateUnit =
                s.deductionPolicy?.mode === "PER_HOUR"
                  ? isId
                    ? "/jam"
                    : "/hr"
                  : isId
                  ? "/mnt"
                  : "/min";

              return (
                <Card key={s.id} className="flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-[16px] font-semibold tracking-tight text-[var(--hig-text)] truncate">
                            {s.name}
                          </h3>
                          {s.isOvernight && (
                            <Badge tone="purple">{isId ? "Lintas Hari" : "Overnight"}</Badge>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[15px] font-semibold text-[var(--hig-accent)] tabular-nums">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {s.startTime} – {s.endTime} WIB
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-[var(--hig-surface-alt)] text-[var(--hig-text-secondary)] shrink-0 tabular-nums">
                        <Users className="w-3 h-3" />
                        {empCount} {isId ? "Karyawan" : empCount === 1 ? "Employee" : "Employees"}
                      </span>
                    </div>

                    {/* 7-Day Schedule Pills */}
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {WEEK_DAYS.map((day) => {
                        const active = activeDays.has(day.code);
                        return (
                          <span
                            key={day.code}
                            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold transition-colors ${
                              active
                                ? "bg-[rgba(0,113,227,0.12)] text-[var(--hig-accent)]"
                                : "bg-[var(--hig-surface-alt)] text-[var(--hig-text-tertiary)]"
                            }`}
                          >
                            {isId ? day.idLabel : day.enLabel}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bottom Metadata + Actions */}
                  <div className="mt-5 pt-3.5 border-t border-[var(--hig-separator)] flex items-center justify-between gap-3">
                    <div className="text-[12px] text-[var(--hig-text-secondary)] tabular-nums truncate">
                      <span>
                        {isId ? "Toleransi:" : "Grace:"}{" "}
                        <strong className="font-semibold text-[var(--hig-text)]">
                          {s.gracePeriodMinutes} {isId ? "Menit" : "min"}
                        </strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {s.deductionPolicy && (
                        <span className="text-[12px] text-[var(--hig-text-secondary)] tabular-nums hidden sm:inline">
                          {s.deductionPolicy.mode === "PER_HOUR"
                            ? isId
                              ? "Potongan Per Jam"
                              : "Per-Hour"
                            : isId
                            ? "Potongan Per Menit"
                            : "Per-Minute"}{" "}
                          ({formatIdr(s.deductionPolicy.rate)}
                          {rateUnit})
                        </span>
                      )}
                      <div className="flex items-center gap-0.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEditShift(s)}
                          title={t.shifts.editShift}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDeleteTarget({ kind: "shift", id: s.id, name: s.name })
                          }
                          title={t.app.delete}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[var(--hig-red)]" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {loading && policies.length === 0 ? (
            <Card>
              <EmptyState title={t.app.loading} />
            </Card>
          ) : policies.length === 0 ? (
            <Card>
              <EmptyState title={t.app.noData} />
            </Card>
          ) : (
            policies.map((p) => {
              const unit =
                p.mode === "PER_HOUR"
                  ? isId
                    ? "jam"
                    : "hour"
                  : isId
                  ? "menit"
                  : "min";
              return (
                <Card key={p.id} padding="none">
                  {/* Policy Card Header */}
                  <div className="px-5 py-4 flex items-center justify-between gap-3 border-b border-[var(--hig-separator)]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <h3 className="text-[15.5px] font-semibold tracking-tight text-[var(--hig-text)] truncate">
                        {p.name}
                      </h3>
                      <Badge tone="green">{isId ? "Aktif" : "Active"}</Badge>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openEditPolicy(p)}
                        title={t.shifts.editPolicy}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setDeleteTarget({ kind: "policy", id: p.id, name: p.name })
                        }
                        title={t.app.delete}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[var(--hig-red)]" />
                      </Button>
                    </div>
                  </div>

                  {/* Clean Apple HIG Key-Value Rows */}
                  <div className="divide-y divide-[var(--hig-separator)] text-[13.5px]">
                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-[var(--hig-text-secondary)]">
                        {isId ? "Skema Potongan" : "Deduction Scheme"}
                      </span>
                      <span className="font-semibold text-[var(--hig-text)]">
                        {p.mode === "PER_HOUR"
                          ? isId
                            ? "Potongan Per Jam"
                            : "Per-Hour Deduction"
                          : isId
                          ? "Potongan Per Menit"
                          : "Per-Minute Deduction"}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-[var(--hig-text-secondary)]">
                        {isId ? "Tarif Keterlambatan" : "Late Deduction Rate"}
                      </span>
                      <span className="font-semibold text-[var(--hig-text)] tabular-nums">
                        {formatIdr(p.rate)} / {unit}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-[var(--hig-text-secondary)]">
                        {isId ? "Toleransi Masuk" : "Check-In Grace Period"}
                      </span>
                      <span className="font-semibold text-[var(--hig-text)] tabular-nums">
                        {p.gracePeriodMinutes} {isId ? "Menit" : "Minutes"}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-[var(--hig-text-secondary)]">
                        {isId ? "Potongan Pulang Cepat" : "Early Check-Out Policy"}
                      </span>
                      <Badge tone={p.enableEarlyCheckOutDeduction !== false ? "green" : "neutral"}>
                        {p.enableEarlyCheckOutDeduction !== false
                          ? isId
                            ? "Aktif · Proporsional"
                            : "Active · Proportional"
                          : isId
                          ? "Nonaktif"
                          : "Disabled"}
                      </Badge>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-[var(--hig-text-secondary)]">
                        {isId ? "Batas Maksimal Harian" : "Daily Maximum Cap"}
                      </span>
                      <span className="font-semibold text-[var(--hig-text)] tabular-nums">
                        {p.maxDeductionPercent}% {isId ? "Gaji Harian" : "Daily Salary"}
                      </span>
                    </div>
                  </div>
                </Card>
              );
            })
          )}

          {/* Interactive Deduction Simulator Card (Mockup 6) */}
          <Card className="space-y-4">
            <div>
              <h3 className="text-[15.5px] font-semibold tracking-tight text-[var(--hig-text)]">
                {isId ? "Simulator Perhitungan Potongan" : "Deduction Calculation Simulator"}
              </h3>
              <p className="text-[12.5px] text-[var(--hig-text-secondary)] mt-0.5">
                {isId
                  ? "Uji rumus sebelum diterapkan ke seluruh tim"
                  : "Test the formula before applying it across your team"}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)] mb-1.5">
                  {isId ? "Tarif / Menit (Rp)" : "Rate / Minute (IDR)"}
                </label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  min={0}
                  step={100}
                  value={simRate}
                  onChange={(e) => setSimRate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)] mb-1.5">
                  {isId ? "Toleransi (Menit)" : "Grace Period (Min)"}
                </label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  min={0}
                  max={60}
                  value={simGrace}
                  onChange={(e) => setSimGrace(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[var(--hig-text-secondary)] font-medium">
                  {isId ? "Contoh Keterlambatan" : "Sample Late Arrival"}
                </span>
                <span className="font-semibold text-[var(--hig-accent)] tabular-nums">
                  {simLateMinutes} {isId ? "menit" : "min"}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={60}
                step={1}
                value={simLateMinutes}
                onChange={(e) => setSimLateMinutes(Number(e.target.value))}
                className="hig-slider"
              />
            </div>

            <div className="rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)] p-4">
              <div className="text-[12px] text-[var(--hig-text-secondary)] mb-1">
                {isId ? "Hasil Simulasi Potongan:" : "Simulated Deduction Result:"}
              </div>
              {billableLate > 0 ? (
                <div className="text-[14.5px] font-semibold text-[var(--hig-text)] tabular-nums">
                  {isId
                    ? `Telat ${simLateMinutes}m – Toleransi ${parsedSimGrace}m = ${billableLate}m × ${formatIdr(
                        parsedSimRate
                      )} = `
                    : `Late ${simLateMinutes}m – Grace ${parsedSimGrace}m = ${billableLate}m × ${formatIdr(
                        parsedSimRate
                      )} = `}
                  <span className="text-[var(--hig-red)]">
                    {formatIdr(simulatedDeduction)}
                  </span>
                </div>
              ) : (
                <div className="text-[14.5px] font-semibold text-[var(--hig-text)] tabular-nums">
                  {isId
                    ? `Telat ${simLateMinutes}m masih dalam toleransi ${parsedSimGrace}m → `
                    : `${simLateMinutes}m is within ${parsedSimGrace}m grace period → `}
                  <span className="text-[var(--hig-green)]">
                    {formatIdr(0)} ({isId ? "Bebas Potongan" : "No Deduction"})
                  </span>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Shift Sheet */}
      <Sheet
        open={shiftSheetOpen}
        onClose={() => setShiftSheetOpen(false)}
        title={editingShift ? t.shifts.editShift : t.shifts.addShift}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShiftSheetOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" form="shift-form" variant="primary" loading={submitting}>
              {t.app.save}
            </Button>
          </>
        }
      >
        <form id="shift-form" onSubmit={saveShift} className="space-y-4">
          <div>
            <label className="block text-[12px] font-medium mb-1.5">{t.shifts.shiftName}</label>
            <input
              className="hig-input"
              value={shiftName}
              onChange={(e) => setShiftName(e.target.value)}
              placeholder={isId ? "Contoh: Shift Pagi — Operasional Buka" : "e.g. Morning Shift"}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.startTime}</label>
              <input
                className="hig-input tabular-nums"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.endTime}</label>
              <input
                className="hig-input tabular-nums"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5">
              {isId ? "Hari Kerja Aktif" : "Active Workdays"}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {WEEK_DAYS.map((day) => {
                const active = selectedDaysSet.has(day.code);
                return (
                  <button
                    key={day.code}
                    type="button"
                    onClick={() => toggleShiftDay(day.code)}
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold border transition-colors ${
                      active
                        ? "bg-[var(--hig-accent)] text-white border-[var(--hig-accent)]"
                        : "bg-[var(--hig-surface-alt)] text-[var(--hig-text-secondary)] border-[var(--hig-border)] hover:text-[var(--hig-text)]"
                    }`}
                  >
                    {isId ? day.idLabel : day.enLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="text-[13px] font-medium">{t.shifts.overnight}</span>
            <ToggleSwitch checked={isOvernight} onChange={setIsOvernight} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.shifts.graceMinutes}
              </label>
              <input
                className="hig-input tabular-nums"
                type="number"
                min={0}
                value={graceMinutes}
                onChange={(e) => setGraceMinutes(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.policy}</label>
              <select
                className="hig-input"
                value={deductionPolicyId}
                onChange={(e) => setDeductionPolicyId(e.target.value)}
                required
              >
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </form>
      </Sheet>

      {/* Policy Sheet */}
      <Sheet
        open={policySheetOpen}
        onClose={() => setPolicySheetOpen(false)}
        title={editingPolicy ? t.shifts.editPolicy : t.shifts.addPolicy}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPolicySheetOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" form="policy-form" variant="primary" loading={submitting}>
              {t.app.save}
            </Button>
          </>
        }
      >
        <form id="policy-form" onSubmit={savePolicy} className="space-y-4">
          <div>
            <label className="block text-[12px] font-medium mb-1.5">{t.shifts.policyName}</label>
            <input
              className="hig-input"
              value={policyName}
              onChange={(e) => setPolicyName(e.target.value)}
              placeholder={isId ? "Contoh: Aturan Standar Toko" : "e.g. Standard Store Policy"}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.mode}</label>
              <select
                className="hig-input"
                value={policyMode}
                onChange={(e) => setPolicyMode(e.target.value as DeductionMode)}
              >
                <option value="PER_MINUTE">
                  {isId ? "Per Menit (PER_MINUTE)" : "Per Minute (PER_MINUTE)"}
                </option>
                <option value="PER_HOUR">
                  {isId ? "Per Jam (PER_HOUR)" : "Per Hour (PER_HOUR)"}
                </option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.rate}</label>
              <input
                className="hig-input tabular-nums"
                type="number"
                value={policyRate}
                onChange={(e) => setPolicyRate(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.rounding}</label>
              <select
                className="hig-input"
                value={policyRounding}
                onChange={(e) => setPolicyRounding(e.target.value as HourlyRounding)}
              >
                <option value="EXACT">EXACT</option>
                <option value="ROUND_UP">ROUND_UP</option>
                <option value="ROUND_DOWN">ROUND_DOWN</option>
                <option value="ROUND_NEAREST">ROUND_NEAREST</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.shifts.graceMinutes}
              </label>
              <input
                className="hig-input tabular-nums"
                type="number"
                value={policyGrace}
                onChange={(e) => setPolicyGrace(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.shifts.maxDeduction}
              </label>
              <input
                className="hig-input tabular-nums"
                type="number"
                value={policyMaxPct}
                onChange={(e) => setPolicyMaxPct(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[13px] font-medium">
              {isId ? "Aktifkan Potongan Pulang Cepat" : "Enable Early Check-Out Deduction"}
            </span>
            <ToggleSwitch checked={policyEarlyOut} onChange={setPolicyEarlyOut} />
          </div>
        </form>
      </Sheet>

      <ConfirmSheet
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === "shift"
            ? isId
              ? `Hapus ${deleteTarget.name}?`
              : `Delete ${deleteTarget.name}?`
            : isId
            ? `Hapus ${deleteTarget?.name ?? "Aturan"}?`
            : `Delete ${deleteTarget?.name ?? "Policy"}?`
        }
        description={
          deleteTarget?.kind === "shift"
            ? t.shifts.confirmDeleteShift
            : t.shifts.confirmDeletePolicy
        }
        confirmLabel={t.app.delete}
        cancelLabel={t.app.cancel}
        destructive
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
