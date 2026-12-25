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
import { cleanShiftName, formatIdr } from "@/i18n";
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

function computeEarliestCheckInLabel(startTime: string, earlyMinutes: number): string | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime.trim());
  if (!match) return null;
  const startTotal = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  const clamped = Math.max(0, Math.min(240, Math.round(earlyMinutes)));
  const openTotal = ((startTotal - clamped) % 1440 + 1440) % 1440;
  const h = String(Math.floor(openTotal / 60)).padStart(2, "0");
  const m = String(openTotal % 60).padStart(2, "0");
  return `${h}:${m}`;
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

  // Shift modal state
  const [shiftSheetOpen, setShiftSheetOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<ShiftItem | null>(null);
  const [shiftName, setShiftName] = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [isOvernight, setIsOvernight] = useState(false);
  const [graceMinutes, setGraceMinutes] = useState("10");
  const [earlyCheckInMinutes, setEarlyCheckInMinutes] = useState("60");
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
    setEarlyCheckInMinutes("60");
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
    setEarlyCheckInMinutes(String(s.earlyCheckInMinutes ?? 60));
    setApplicableDays(s.applicableDays);
    setDeductionPolicyId(s.deductionPolicyId);
    setShiftSheetOpen(true);
  };

  const saveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const parsedEarly = parseInt(earlyCheckInMinutes, 10);
      const safeEarlyCheckIn = Number.isFinite(parsedEarly)
        ? Math.max(0, Math.min(240, parsedEarly))
        : 60;
      const payload = {
        name: shiftName.trim(),
        startTime,
        endTime,
        isOvernight,
        gracePeriodMinutes: Math.max(0, Math.min(240, parseInt(graceMinutes, 10) || 0)),
        earlyCheckInMinutes: safeEarlyCheckIn,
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
      showToast(isId ? "Jadwal shift tersimpan." : "Shift saved.", "success");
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
    setPolicyMode("PROPORTIONAL_HOURLY");
    setPolicyRate("0");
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
        rate: policyMode === "PROPORTIONAL_HOURLY" ? 0 : parseInt(policyRate, 10) || 0,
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
      showToast(isId ? "Aturan potongan tersimpan." : "Policy saved.", "success");
    } catch (err) {
      showToast(DomainError.fromUnknown(err).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedDaysSet = parseApplicableDays(applicableDays);
  const previewRate = Math.max(0, parseInt(policyRate, 10) || 0);
  const previewGrace = Math.max(0, parseInt(policyGrace, 10) || 0);
  const previewBillable = Math.max(0, 25 - previewGrace);
  const previewDeduction = (() => {
    if (previewBillable <= 0) return 0;
    if (policyMode === "PROPORTIONAL_HOURLY") {
      // Sample illustration using Rp 100.000/jam (100.000 / 60 per minute)
      return Math.round((previewBillable / 60) * 100_000);
    }
    if (policyMode !== "PER_HOUR") return previewBillable * previewRate;
    const hoursFraction = previewBillable / 60;
    if (policyRounding === "ROUND_UP") return Math.ceil(hoursFraction) * previewRate;
    if (policyRounding === "ROUND_DOWN") return Math.floor(hoursFraction) * previewRate;
    if (policyRounding === "ROUND_NEAREST") return Math.round(hoursFraction) * previewRate;
    return Math.round(hoursFraction * previewRate);
  })();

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
                          <h3 className="text-[16px] font-semibold tracking-tight text-ink truncate">
                            {cleanShiftName(s.name)}
                          </h3>
                          {s.isOvernight && (
                            <Badge tone="purple">{isId ? "Lintas Hari" : "Overnight"}</Badge>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[15px] font-semibold text-accent tabular-nums">
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {s.startTime} - {s.endTime}
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-surface-alt text-muted shrink-0 tabular-nums">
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
                                ? "bg-accent-tint text-accent"
                                : "bg-surface-alt text-subtle"
                            }`}
                          >
                            {isId ? day.idLabel : day.enLabel}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bottom Metadata + Actions */}
                  <div className="mt-5 pt-3.5 border-t border-separator flex items-center justify-between gap-3">
                    <div className="text-[12px] text-muted tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <span>
                        {isId ? "Toleransi:" : "Grace:"}{" "}
                        <strong className="font-semibold text-ink">
                          {s.gracePeriodMinutes} {isId ? "Menit" : "min"}
                        </strong>
                      </span>
                      <span>
                        {isId ? "Buka absen:" : "Check-in opens:"}{" "}
                        <strong className="font-semibold text-ink">
                          {computeEarliestCheckInLabel(s.startTime, s.earlyCheckInMinutes ?? 60) ??
                            `${s.earlyCheckInMinutes ?? 60} ${isId ? "mnt" : "min"}`}
                        </strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {s.deductionPolicy && (
                        <span className="text-[12px] text-muted tabular-nums hidden sm:inline">
                          {s.deductionPolicy.mode === "PROPORTIONAL_HOURLY"
                            ? isId
                              ? "Proporsional Gaji/Jam (÷60/mnt)"
                              : "Auto Salary/Hr (÷60/min)"
                            : s.deductionPolicy.mode === "PER_HOUR"
                            ? `${isId ? "Potongan Per Jam" : "Per-Hour"} (${formatIdr(s.deductionPolicy.rate)}${rateUnit})`
                            : `${isId ? "Potongan Per Menit" : "Per-Minute"} (${formatIdr(s.deductionPolicy.rate)}${rateUnit})`}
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
                          <Trash2 className="w-3.5 h-3.5 text-danger" />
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
                  <div className="px-5 py-4 flex items-center justify-between gap-3 border-b border-separator">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <h3 className="text-[15.5px] font-semibold tracking-tight text-ink truncate">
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
                        <Trash2 className="w-3.5 h-3.5 text-danger" />
                      </Button>
                    </div>
                  </div>

                  {/* Clean Apple HIG Key-Value Rows */}
                  <div className="divide-y divide-separator text-[13.5px]">
                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-muted">
                        {isId ? "Skema Potongan" : "Deduction Scheme"}
                      </span>
                      <span className="font-semibold text-ink">
                        {p.mode === "PROPORTIONAL_HOURLY"
                          ? isId
                            ? "Otomatis dari Gaji/Jam (÷ 60 menit)"
                            : "Auto from Hourly Salary (÷ 60 min)"
                          : p.mode === "PER_HOUR"
                          ? isId
                            ? "Potongan Per Jam"
                            : "Per-Hour Deduction"
                          : isId
                          ? "Potongan Per Menit"
                          : "Per-Minute Deduction"}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-muted">
                        {isId ? "Tarif Keterlambatan" : "Late Deduction Rate"}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        {p.mode === "PROPORTIONAL_HOURLY"
                          ? isId
                            ? "Gaji/Jam ÷ 60 per menit"
                            : "Hourly Wage ÷ 60 / min"
                          : p.mode === "PER_HOUR" && p.hourlyRounding === "EXACT"
                          ? `${formatIdr(p.rate)} / ${unit} (${formatIdr(Math.round(p.rate / 60))}/${isId ? "mnt" : "min"})`
                          : `${formatIdr(p.rate)} / ${unit}`}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-muted">
                        {isId ? "Toleransi Masuk" : "Check-In Grace Period"}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        {p.gracePeriodMinutes} {isId ? "Menit" : "Minutes"}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <span className="text-muted">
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
                      <span className="text-muted">
                        {isId ? "Batas Maksimal Harian" : "Daily Maximum Cap"}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        {p.maxDeductionPercent}% {isId ? "Gaji Harian" : "Daily Salary"}
                      </span>
                    </div>
                  </div>
                </Card>
              );
            })
          )}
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
              placeholder={isId ? "Contoh: Shift Pagi" : "e.g. Morning Shift"}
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
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setStartTime(nextStart);
                  if (nextStart && endTime && endTime < nextStart) {
                    setIsOvernight(true);
                  }
                }}
                required
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.endTime}</label>
              <input
                className="hig-input tabular-nums"
                type="time"
                value={endTime}
                onChange={(e) => {
                  const nextEnd = e.target.value;
                  setEndTime(nextEnd);
                  if (startTime && nextEnd && nextEnd < startTime) {
                    setIsOvernight(true);
                  }
                }}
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
                        ? "bg-accent text-white border-accent"
                        : "bg-surface-alt text-muted border-line hover:text-ink"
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
                max={240}
                value={graceMinutes}
                onChange={(e) => setGraceMinutes(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">
                {t.shifts.earlyCheckInMinutes}
              </label>
              <input
                className="hig-input tabular-nums"
                type="number"
                min={0}
                max={240}
                value={earlyCheckInMinutes}
                onChange={(e) => setEarlyCheckInMinutes(e.target.value)}
              />
              {(() => {
                const parsed = parseInt(earlyCheckInMinutes, 10);
                const previewMins = Number.isFinite(parsed) ? Math.max(0, Math.min(240, parsed)) : 60;
                const openAt = computeEarliestCheckInLabel(startTime, previewMins);
                if (!openAt) return null;
                return (
                  <p className="mt-1 text-[11px] text-muted tabular-nums">
                    {isId
                      ? `Absen masuk dibuka mulai ${openAt} (${previewMins} mnt sebelum shift)`
                      : `Check-in opens at ${openAt} (${previewMins} min before shift)`}
                  </p>
                );
              })()}
            </div>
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
              placeholder={isId ? "Contoh: Potongan Proporsional Gaji/Jam" : "e.g. Proportional Hourly Deduction"}
              required
            />
          </div>
          <div className={policyMode === "PROPORTIONAL_HOURLY" ? "space-y-2" : "grid grid-cols-2 gap-3"}>
            <div>
              <label className="block text-[12px] font-medium mb-1.5">{t.shifts.mode}</label>
              <select
                className="hig-input"
                value={policyMode}
                onChange={(e) => {
                  const next = e.target.value as DeductionMode;
                  setPolicyMode(next);
                  if (next === "PER_HOUR") {
                    setPolicyRounding("EXACT");
                    if (!parseInt(policyRate, 10)) setPolicyRate("100000");
                  } else if (next === "PER_MINUTE") {
                    if (!parseInt(policyRate, 10)) setPolicyRate("500");
                  } else {
                    setPolicyRate("0");
                  }
                }}
              >
                <option value="PROPORTIONAL_HOURLY">
                  {isId ? "Otomatis dari Gaji/Jam (Gaji ÷ 60 / menit)" : "Auto from Hourly Salary (Rate ÷ 60 / min)"}
                </option>
                <option value="PER_HOUR">
                  {isId ? "Tarif Tetap Per Jam (÷ 60 / menit)" : "Fixed Per Hour (÷ 60 / min)"}
                </option>
                <option value="PER_MINUTE">
                  {isId ? "Tarif Tetap Per Menit" : "Fixed Per Minute"}
                </option>
              </select>
            </div>
            {policyMode !== "PROPORTIONAL_HOURLY" && (
              <div>
                <label className="block text-[12px] font-medium mb-1.5">{t.shifts.rate}</label>
                <input
                  className="hig-input tabular-nums"
                  type="number"
                  min={1}
                  value={policyRate}
                  onChange={(e) => setPolicyRate(e.target.value)}
                  required
                />
                {policyMode === "PER_HOUR" && previewRate > 0 && (
                  <p className="mt-1 text-[11px] text-muted tabular-nums">
                    = {formatIdr(Math.round(previewRate / 60))} / {isId ? "menit" : "min"} ({formatIdr(previewRate)} ÷ 60)
                  </p>
                )}
              </div>
            )}
          </div>
          <div className={`grid gap-3 ${policyMode === "PER_HOUR" ? "grid-cols-3" : "grid-cols-2"}`}>
            {policyMode === "PER_HOUR" && (
              <div>
                <label className="block text-[12px] font-medium mb-1.5">{t.shifts.rounding}</label>
                <select
                  className="hig-input"
                  value={policyRounding}
                  onChange={(e) => setPolicyRounding(e.target.value as HourlyRounding)}
                >
                  <option value="EXACT">{isId ? "Proporsional (÷ 60 mnt)" : "Exact (÷ 60 min)"}</option>
                  <option value="ROUND_UP">{isId ? "Bulatkan ke Atas" : "Round Up"}</option>
                  <option value="ROUND_DOWN">{isId ? "Bulatkan ke Bawah" : "Round Down"}</option>
                  <option value="ROUND_NEAREST">{isId ? "Bulatkan Terdekat" : "Round Nearest"}</option>
                </select>
              </div>
            )}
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
          <div className="rounded-xl bg-surface-alt border border-separator px-3.5 py-2.5 text-[12px] text-muted tabular-nums space-y-1">
            <div>
              {policyMode === "PROPORTIONAL_HOURLY"
                ? isId
                  ? "Simulasi gaji Rp 100.000/jam (Rp 1.667/mnt), telat 25 menit: "
                  : "Sample Rp 100,000/hr (Rp 1,667/min), 25m late: "
                : isId
                ? "Contoh telat 25 menit: "
                : "Example (25m late): "}
              <strong className="text-ink font-semibold">
                {previewBillable > 0
                  ? formatIdr(previewDeduction)
                  : isId
                  ? "Rp0 (dalam toleransi)"
                  : "Rp0 (within grace)"}
              </strong>
            </div>
            {policyMode === "PROPORTIONAL_HOURLY" && (
              <div className="text-[11px] text-subtle">
                {isId
                  ? "Otomatis mengikuti gaji per jam tiap karyawan (Gaji/Jam ÷ 60 per menit keterlambatan)."
                  : "Automatically scales with each employee's hourly wage (Hourly Rate ÷ 60 per late minute)."}
              </div>
            )}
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
