"use client";

import React, { useState, useEffect } from "react";
import { formatIDR } from "@/lib/utils";
import { formatJakartaTime } from "@/lib/timezone";
import { History, Calendar, CheckCircle2, AlertCircle, ArrowLeft } from "lucide-react";
import Link from "next/link";

interface HistoryRecord {
  id: string;
  shiftDate: string;
  checkInTime: string;
  checkOutTime: string | null;
  status: string;
  lateMinutes: number;
  dailySalarySnapshot: number;
  lateDeduction: number;
  netDailyEarnings: number;
  shift: {
    name: string;
    startTime: string;
    endTime: string;
  };
}

export default function EmployeeHistoryPage() {
  const [records, setRecords] = useState<HistoryRecord[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = sessionStorage.getItem("cg_employee_history_cache");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && Array.isArray(parsed.records)) return parsed.records;
        }
      } catch {}
    }
    return [];
  });
  const [orgTimezone, setOrgTimezone] = useState<string>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = sessionStorage.getItem("cg_employee_history_cache");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.timezone) return parsed.timezone;
        }
      } catch {}
    }
    return "Asia/Jakarta";
  });
  const [summary, setSummary] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = sessionStorage.getItem("cg_employee_history_cache");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.summary) return parsed.summary;
        }
      } catch {}
    }
    return {
      totalCompletedDays: 0,
      totalEarned: 0,
      totalDeducted: 0,
    };
  });
  const [loading, setLoading] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return !sessionStorage.getItem("cg_employee_history_cache");
      } catch {}
    }
    return true;
  });

  useEffect(() => {
    fetch("/api/employee/history", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401 || r.status === 403) {
          if (typeof window !== "undefined") {
            try {
              sessionStorage.removeItem("cg_employee_history_cache");
              sessionStorage.removeItem("cg_employee_dashboard_cache");
            } catch {}
            window.location.href = "/login";
          }
          return;
        }
        if (!r.ok) return;
        const data = await r.json();
        setRecords(data.records || []);
        if (data.timezone) setOrgTimezone(data.timezone);
        if (data.summary) setSummary(data.summary);
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem("cg_employee_history_cache", JSON.stringify(data));
          } catch {}
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
            Attendance & Earnings
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Transparent ledger of your daily wages and deductions.
          </p>
        </div>
      </div>

      {/* Aggregate KPI Summary Cards */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="liquid-glass p-3.5 rounded-2xl">
          <span className="text-[10px] text-neutral-400 uppercase font-semibold block tracking-wider">Completed</span>
          <span className="text-base font-semibold text-neutral-900 dark:text-neutral-100 tabular-nums">
            {summary.totalCompletedDays}d
          </span>
        </div>
        <div className="liquid-glass p-3.5 rounded-2xl">
          <span className="text-[10px] text-neutral-400 uppercase font-semibold block tracking-wider">Deductions</span>
          <span className="text-base font-semibold text-red-600 dark:text-red-400 tabular-nums">
            -{formatIDR(summary.totalDeducted)}
          </span>
        </div>
        <div className="liquid-glass p-3.5 rounded-2xl">
          <span className="text-[10px] text-neutral-400 uppercase font-semibold block tracking-wider">Net Earned</span>
          <span className="text-base font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {formatIDR(summary.totalEarned)}
          </span>
        </div>
      </div>

      {/* Attendance Records List */}
      <div className="space-y-3">
        {loading ? (
          <div className="text-center py-16 text-xs text-neutral-400">Loading attendance records...</div>
        ) : records.length === 0 ? (
          <div className="liquid-glass p-8 rounded-3xl text-center text-xs text-neutral-400">
            No completed attendance records found.
          </div>
        ) : (
          records.map((r) => {
            const isCompleted = r.status === "COMPLETED" || r.status === "LATE_COMPLETED";
            return (
              <div key={r.id} className="liquid-glass p-4 rounded-3xl space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
                    <Calendar className="w-3.5 h-3.5 text-blue-500" />
                    <span>{r.shiftDate}</span>
                  </div>
                  <span
                    className={`liquid-glass-pill px-2.5 py-0.5 text-[10px] font-semibold ${
                      r.status === "COMPLETED"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                        : r.status === "LATE_COMPLETED"
                        ? "bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30"
                        : "bg-neutral-500/15 text-neutral-700 dark:text-neutral-300 border border-neutral-500/20"
                    }`}
                  >
                    {r.status}
                  </span>
                </div>

                <div className="text-neutral-500 text-[11px]">
                  {r.shift.name} ({r.shift.startTime} – {r.shift.endTime})
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/40 dark:border-white/10 text-neutral-600 dark:text-neutral-400 text-[11px]">
                  <div>
                    Check-In: <span className="font-mono font-medium text-neutral-800 dark:text-neutral-200">{formatJakartaTime(r.checkInTime, false, orgTimezone)}</span>
                  </div>
                  <div>
                    Check-Out: <span className="font-mono font-medium text-neutral-800 dark:text-neutral-200">{r.checkOutTime ? formatJakartaTime(r.checkOutTime, false, orgTimezone) : "--"}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-2 border-t border-white/40 dark:border-white/10">
                  <span className="text-neutral-500 text-[11px]">
                    {r.lateMinutes > 0 ? (
                      <span className="text-red-600 dark:text-red-400 font-medium">{r.lateMinutes}m late (-{formatIDR(r.lateDeduction)})</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">On Time</span>
                    )}
                  </span>
                  <span className="font-semibold text-sm text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {isCompleted ? formatIDR(r.netDailyEarnings) : "In Progress"}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
