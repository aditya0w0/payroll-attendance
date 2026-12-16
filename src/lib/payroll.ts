/**
 * Daily Salary & Late Deduction Computation Engine
 * Strict Integer IDR Currency calculations.
 */

const IDR_FORMATTER = new Intl.NumberFormat("id-ID");
const fmtIdr = (n: number) => IDR_FORMATTER.format(Math.round(n));

export interface DeductionPolicyConfig {
  mode: "PER_MINUTE" | "PER_HOUR" | string;
  rate: number; // e.g. 500 for Rp500/min or 10000 for Rp10,000/hr
  hourlyRounding?: "EXACT" | "ROUND_UP" | "ROUND_DOWN" | "ROUND_NEAREST" | string;
  gracePeriodMinutes?: number;
  maxDeductionPercent?: number; // default 100
  enableEarlyCheckOutDeduction?: boolean;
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

  if (policy.mode === "PER_HOUR") {
    const hoursFraction = lateMinutes / 60.0;
    const rounding = policy.hourlyRounding || "ROUND_UP";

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
      // EXACT
      lateDeduction = Math.round(hoursFraction * safeRate);
      policyDesc = `Per Jam (Proporsional): ${lateMinutes} mnt x Rp${fmtIdr(safeRate)}/jam = Rp${fmtIdr(lateDeduction)}`;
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
  if (policy.mode === "PER_HOUR") {
    const hrs = earlyMinutes / 60.0;
    const rounding = policy.hourlyRounding || "ROUND_UP";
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
