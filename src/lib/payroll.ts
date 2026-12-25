/**
 * Daily Salary & Late Deduction Computation Engine
 * Strict Integer IDR Currency calculations.
 */

const IDR_FORMATTER = new Intl.NumberFormat("id-ID");
const fmtIdr = (n: number) => IDR_FORMATTER.format(Math.round(n));

export interface DeductionPolicyConfig {
  mode: "PER_MINUTE" | "PER_HOUR" | "PROPORTIONAL_HOURLY" | string;
  rate: number; // e.g. 500 for Rp500/min or 100000 for Rp100,000/hr (ignored for PROPORTIONAL_HOURLY unless no employee rate)
  hourlyRounding?: "EXACT" | "ROUND_UP" | "ROUND_DOWN" | "ROUND_NEAREST" | string;
  gracePeriodMinutes?: number;
  maxDeductionPercent?: number; // default 100
  enableEarlyCheckOutDeduction?: boolean;
  /** Optional snapshot of employee's effective hourly rate in IDR/hour (used by PROPORTIONAL_HOURLY mode). */
  employeeHourlyRate?: number | null;
  /** Optional scheduled shift duration in minutes (used to derive implied hourly rate for DAILY employees). */
  shiftDurationMinutes?: number | null;
}

/**
 * Computes an employee's scheduled gross pay for one shift in strict integer IDR.
 * - HOURLY: round(hourlyRate * (shiftDurationMinutes / 60))
 * - DAILY: dailySalary
 */
export function resolveShiftGrossSalary(params: {
  salaryType?: string | null;
  dailySalary: number;
  hourlyRate?: number | null;
  shiftDurationMinutes?: number | null;
}): { grossDailySalary: number; effectiveHourlyRate: number } {
  const durationMins =
    typeof params.shiftDurationMinutes === "number" &&
    Number.isFinite(params.shiftDurationMinutes) &&
    params.shiftDurationMinutes > 0
      ? params.shiftDurationMinutes
      : 480; // default 8 hours

  if (
    params.salaryType === "HOURLY" &&
    typeof params.hourlyRate === "number" &&
    Number.isFinite(params.hourlyRate) &&
    params.hourlyRate > 0
  ) {
    const cleanHourly = Math.round(params.hourlyRate);
    const grossDailySalary = Math.max(0, Math.round(cleanHourly * (durationMins / 60)));
    return { grossDailySalary, effectiveHourlyRate: cleanHourly };
  }

  const cleanDaily =
    Number.isFinite(params.dailySalary) && params.dailySalary > 0
      ? Math.round(params.dailySalary)
      : 0;
  const effectiveHourlyRate = Math.max(0, Math.round(cleanDaily / (durationMins / 60)));
  return { grossDailySalary: cleanDaily, effectiveHourlyRate };
}

function resolveEffectiveHourlyRateForPolicy(
  dailySalary: number,
  policy: DeductionPolicyConfig
): number {
  if (
    typeof policy.employeeHourlyRate === "number" &&
    Number.isFinite(policy.employeeHourlyRate) &&
    policy.employeeHourlyRate > 0
  ) {
    return policy.employeeHourlyRate;
  }
  const durationMins =
    typeof policy.shiftDurationMinutes === "number" &&
    Number.isFinite(policy.shiftDurationMinutes) &&
    policy.shiftDurationMinutes > 0
      ? policy.shiftDurationMinutes
      : 480;
  if (dailySalary > 0) {
    return dailySalary / (durationMins / 60);
  }
  return Number.isFinite(policy.rate) && policy.rate > 0 ? policy.rate : 0;
}

export interface LateCalculationResult {
  isLate: boolean;
  lateMinutes: number;
  gracePeriodMinutes: number;
  dailySalary: number;
  lateDeduction: number;
  netDailyEarnings: number;
  policyDescription: string;
}

/**
 * Calculates late arrival minutes and exact IDR deduction based on owner's policy.
 */
export function calculateLateDeduction(
  actualCheckIn: Date,
  scheduledStart: Date,
  dailySalary: number,
  policy: DeductionPolicyConfig,
  shiftGraceMinutes?: number
): LateCalculationResult {
  const safeSalary = Number.isFinite(dailySalary) && dailySalary > 0 ? Math.round(dailySalary) : 0;
  const safeRate = Number.isFinite(policy.rate) && policy.rate > 0 ? policy.rate : 0;
  const rawGrace = shiftGraceMinutes ?? policy.gracePeriodMinutes ?? 10;
  const graceMinutes = Number.isFinite(rawGrace) && rawGrace >= 0 ? Math.round(rawGrace) : 10;

  const actualMs = actualCheckIn instanceof Date ? actualCheckIn.getTime() : NaN;
  const scheduledMs = scheduledStart instanceof Date ? scheduledStart.getTime() : NaN;
  if (!Number.isFinite(actualMs) || !Number.isFinite(scheduledMs)) {
    return {
      isLate: false,
      lateMinutes: 0,
      gracePeriodMinutes: graceMinutes,
      dailySalary: safeSalary,
      lateDeduction: 0,
      netDailyEarnings: safeSalary,
      policyDescription: "Invalid timestamp input; no deduction applied.",
    };
  }

  // Calculate difference in milliseconds
  const diffMs = actualMs - scheduledMs;
  const rawDiffMinutes = Math.floor(diffMs / (1000 * 60));

  // If actual check-in is before or within grace period, no deduction
  if (rawDiffMinutes <= graceMinutes) {
    return {
      isLate: false,
      lateMinutes: 0,
      gracePeriodMinutes: graceMinutes,
      dailySalary: safeSalary,
      lateDeduction: 0,
      netDailyEarnings: safeSalary,
      policyDescription: `On time (within ${graceMinutes}m grace window).`,
    };
  }

  // Late Minutes = max(0, Actual Check-in - Scheduled Start - Grace Period)
  const lateMinutes = rawDiffMinutes - graceMinutes;

  let lateDeduction = 0;
  let policyDesc = "";

  if (policy.mode === "PROPORTIONAL_HOURLY") {
    // Auto-prorated from employee's hourly wage: (hourlyRate / 60) * lateMinutes
    const hourlyBase = resolveEffectiveHourlyRateForPolicy(safeSalary, policy);
    const perMinuteRate = hourlyBase / 60.0;
    lateDeduction = Math.round(lateMinutes * perMinuteRate);
    policyDesc = `Proporsional Gaji/Jam: ${lateMinutes} mnt x (Rp${fmtIdr(hourlyBase)} ÷ 60) = Rp${fmtIdr(lateDeduction)}`;
  } else if (policy.mode === "PER_HOUR") {
    const hoursFraction = lateMinutes / 60.0;
    const rounding = policy.hourlyRounding || "EXACT";

    if (rounding === "ROUND_UP") {
      const units = Math.ceil(hoursFraction);
      lateDeduction = units * safeRate;
      policyDesc = `Per Jam (Bulat Atas): ${units} jam x Rp${fmtIdr(safeRate)} = Rp${fmtIdr(lateDeduction)}`;
    } else if (rounding === "ROUND_DOWN") {
      const units = Math.floor(hoursFraction);
      lateDeduction = units * safeRate;
      policyDesc = `Per Jam (Bulat Bawah): ${units} jam x Rp${fmtIdr(safeRate)} = Rp${fmtIdr(lateDeduction)}`;
    } else if (rounding === "ROUND_NEAREST") {
      const units = Math.round(hoursFraction);
      lateDeduction = units * safeRate;
      policyDesc = `Per Jam (Terdekat): ${units} jam x Rp${fmtIdr(safeRate)} = Rp${fmtIdr(lateDeduction)}`;
    } else {
      // EXACT: rate / 60 per minute
      lateDeduction = Math.round(hoursFraction * safeRate);
      policyDesc = `Per Jam (Proporsional): ${lateMinutes} mnt x (Rp${fmtIdr(safeRate)} ÷ 60) = Rp${fmtIdr(lateDeduction)}`;
    }
  } else {
    // Mode A: PER_MINUTE (Default)
    lateDeduction = lateMinutes * safeRate;
    policyDesc = `Per Menit: ${lateMinutes} mnt x Rp${fmtIdr(safeRate)}/mnt = Rp${fmtIdr(lateDeduction)}`;
  }

  // Cap maximum deduction cleanly inside [0, 100]% of daily salary
  const rawCap = policy.maxDeductionPercent ?? 100;
  const maxCapPercent = Number.isFinite(rawCap) ? Math.max(0, Math.min(100, rawCap)) : 100;
  const maxDeductionLimit = Math.round(safeSalary * (maxCapPercent / 100));

  lateDeduction = Math.max(0, Math.round(lateDeduction));
  if (lateDeduction > maxDeductionLimit) {
    lateDeduction = maxDeductionLimit;
    policyDesc += ` (Maksimal harian: Rp${fmtIdr(maxDeductionLimit)})`;
  }

  const netDailyEarnings = Math.max(0, safeSalary - lateDeduction);

  return {
    isLate: true,
    lateMinutes,
    gracePeriodMinutes: graceMinutes,
    dailySalary: safeSalary,
    lateDeduction,
    netDailyEarnings,
    policyDescription: policyDesc,
  };
}

/**
 * Calculates additional deduction for unapproved early check-out when enabled in policy.
 */
export function calculateEarlyCheckOutDeduction(
  earlyMinutes: number,
  dailySalary: number,
  existingLateDeduction: number,
  policy: DeductionPolicyConfig
): { totalDeduction: number; earlyDeduction: number; netDailyEarnings: number } {
  const safeSalary = Number.isFinite(dailySalary) && dailySalary > 0 ? Math.round(dailySalary) : 0;
  const safeLate = Number.isFinite(existingLateDeduction) && existingLateDeduction > 0 ? Math.round(existingLateDeduction) : 0;

  if (!policy.enableEarlyCheckOutDeduction || !Number.isFinite(earlyMinutes) || earlyMinutes <= 0) {
    return {
      earlyDeduction: 0,
      totalDeduction: safeLate,
      netDailyEarnings: Math.max(0, safeSalary - safeLate),
    };
  }

  const safeRate = Number.isFinite(policy.rate) && policy.rate > 0 ? policy.rate : 0;
  let earlyDeduction = 0;
  if (policy.mode === "PROPORTIONAL_HOURLY") {
    const hourlyBase = resolveEffectiveHourlyRateForPolicy(safeSalary, policy);
    earlyDeduction = Math.round((earlyMinutes / 60.0) * hourlyBase);
  } else if (policy.mode === "PER_HOUR") {
    const hrs = earlyMinutes / 60.0;
    const rounding = policy.hourlyRounding || "EXACT";
    const units =
      rounding === "ROUND_UP"
        ? Math.ceil(hrs)
        : rounding === "ROUND_DOWN"
        ? Math.floor(hrs)
        : rounding === "ROUND_NEAREST"
        ? Math.round(hrs)
        : hrs;
    earlyDeduction = Math.round(units * safeRate);
  } else {
    earlyDeduction = Math.round(earlyMinutes * safeRate);
  }

  const rawCap = policy.maxDeductionPercent ?? 100;
  const maxCapPercent = Number.isFinite(rawCap) ? Math.max(0, Math.min(100, rawCap)) : 100;
  const maxTotal = Math.round(safeSalary * (maxCapPercent / 100));
  const totalDeduction = Math.min(maxTotal, safeLate + Math.max(0, earlyDeduction));
  return {
    earlyDeduction: Math.max(0, totalDeduction - safeLate),
    totalDeduction,
    netDailyEarnings: Math.max(0, safeSalary - totalDeduction),
  };
}
