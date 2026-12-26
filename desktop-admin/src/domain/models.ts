export interface AppConfig {
  apiBaseUrl: string;
  auth0Domain: string;
  auth0ClientId: string;
  auth0Audience?: string | null;
  callbackPort: number;
}

export interface AdminUser {
  id: string;
  email: string;
  username: string;
  role: string;
  name?: string | null;
  picture?: string | null;
}

export interface PendingActivation {
  activationToken: string;
  email: string;
  name?: string | null;
  picture?: string | null;
}

export interface AuthSession {
  authenticated: boolean;
  user: AdminUser | null;
  provider?: string | null;
  pendingActivation?: PendingActivation | null;
}

export type EmploymentStatus = "PERMANENT" | "CONTRACT" | "PROBATION";
export type AccountStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED";
export type SalaryType = "DAILY" | "HOURLY";
export type DeductionMode = "PER_MINUTE" | "PER_HOUR" | "PROPORTIONAL_HOURLY";
export type HourlyRounding = "EXACT" | "ROUND_UP" | "ROUND_DOWN" | "ROUND_NEAREST";
export type AttendanceStatus =
  | "CHECKED_IN"
  | "COMPLETED"
  | "LATE_COMPLETED"
  | "EXCEPTION"
  | "REJECTED";

export function isAttendanceRejected(rec: Pick<AttendanceRecordItem, "status" | "manualCorrectionNote">): boolean {
  if (rec.status === "REJECTED") return true;
  if (rec.status === "EXCEPTION" && rec.manualCorrectionNote && /rejected|ditolak/i.test(rec.manualCorrectionNote)) {
    return true;
  }
  return false;
}

export function isAttendanceLatePendingReview(
  rec: Pick<
    AttendanceRecordItem,
    "status" | "lateMinutes" | "lateDeductionWaived" | "lateReviewDismissed" | "manualCorrectionNote"
  >
): boolean {
  if (isAttendanceRejected(rec)) return false;
  if (rec.lateDeductionWaived || rec.lateReviewDismissed) return false;
  return (rec.lateMinutes ?? 0) > 0;
}

export function isAttendancePendingApproval(
  rec: Partial<
    Pick<
      AttendanceRecordItem,
      | "lateMinutes"
      | "lateDeductionWaived"
      | "lateReviewDismissed"
    >
  > &
    Pick<
      AttendanceRecordItem,
      "status" | "checkOutTime" | "shiftDate" | "isEarlyCheckOut" | "earlyCheckOutApproved" | "manualCorrectionNote"
    >,
  todayDate: string
): boolean {
  if (isAttendanceRejected(rec)) return false;
  if (rec.status === "EXCEPTION") return true;
  if (rec.status === "CHECKED_IN" && !rec.checkOutTime && rec.shiftDate < todayDate) return true;
  if (rec.isEarlyCheckOut && !rec.earlyCheckOutApproved) {
    if (rec.manualCorrectionNote && /rejected|ditolak/i.test(rec.manualCorrectionNote)) {
      return false;
    }
    return true;
  }
  if (
    !rec.lateDeductionWaived &&
    !rec.lateReviewDismissed &&
    (rec.lateMinutes ?? 0) > 0
  ) {
    return true;
  }
  return false;
}

export interface OrganizationInfo {
  id: string;
  name: string;
  locationLabel?: string | null;
  displayName?: string;
  slug: string;
  joinCode: string;
  timezone: string;
  createdAt?: string;
}

export interface DeductionPolicyItem {
  id: string;
  name: string;
  mode: DeductionMode;
  rate: number;
  hourlyRounding: HourlyRounding;
  gracePeriodMinutes: number;
  maxDeductionPercent: number;
  enableEarlyCheckOutDeduction?: boolean;
  createdAt?: string;
  _count?: {
    shifts: number;
  };
}

export interface ShiftItem {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  gracePeriodMinutes: number;
  earlyCheckInMinutes?: number;
  applicableDays: string;
  deductionPolicyId: string;
  deductionPolicy?: DeductionPolicyItem;
  _count?: {
    employees: number;
  };
}

export interface DeviceRegistrationItem {
  id: string;
  userId: string;
  deviceFingerprint?: string | null;
  deviceName: string;
  platform: string;
  registeredAt: string;
  lastSeenAt: string;
  isActive: boolean;
  status: string;
  assuranceTier?: string;
  user?: {
    id: string;
    email: string;
    username: string;
    employeeProfile?: {
      fullName: string;
      employeeId: string;
    } | null;
  };
}

export interface DeviceUnlockRequestItem {
  id: string;
  requestCode: string;
  unlockCode: string;
  userId: string;
  requestedDeviceName: string;
  previousDeviceName?: string | null;
  riskScore: number;
  reason?: string | null;
  status: string;
  ipAddress?: string | null;
  expiresAt: string;
  createdAt: string;
  user?: {
    id: string;
    email: string;
    username: string;
    employeeProfile?: {
      fullName: string;
      employeeId: string;
    } | null;
  };
}

export interface EmployeeSalaryHistoryItem {
  id: string;
  previousSalary: number;
  newSalary: number;
  effectiveDate: string;
  reason?: string | null;
}

export interface EmployeeItem {
  id: string;
  userId: string;
  employeeId: string;
  fullName: string;
  position?: string | null;
  bankAccount?: string | null;
  salaryType?: SalaryType;
  hourlyRate?: number | null;
  dailySalary: number;
  shiftId: string;
  branchId?: string | null;
  employmentStatus: EmploymentStatus;
  joinedAt: string;
  user: {
    id: string;
    email: string;
    username: string;
    status: AccountStatus;
    createdAt: string;
    deviceRegistration?: DeviceRegistrationItem | null;
  };
  shift: ShiftItem;
  salaryHistory?: EmployeeSalaryHistoryItem[];
}

export interface AttendanceRecordItem {
  id: string;
  employeeId: string;
  shiftId: string;
  shiftDate: string;
  checkInTime: string;
  checkOutTime?: string | null;
  scheduledStartTime: string;
  scheduledEndTime: string;
  status: AttendanceStatus;
  lateMinutes: number;
  dailySalarySnapshot: number;
  lateDeduction: number;
  netDailyEarnings: number;
  checkInDistanceMeters?: number | null;
  checkOutDistanceMeters?: number | null;
  isEarlyCheckOut?: boolean;
  earlyCheckOutMinutes?: number;
  earlyCheckOutReason?: string | null;
  earlyCheckOutApproved?: boolean;
  lateDeductionWaived?: boolean;
  lateReviewDismissed?: boolean;
  manualCorrectionNote?: string | null;
  correctedByUserId?: string | null;
  updatedAt?: string | null;
  employee: {
    fullName: string;
    employeeId: string;
    position?: string | null;
    dailySalary: number;
  };
  shift: {
    name: string;
    startTime: string;
    endTime: string;
    gracePeriodMinutes: number;
  };
}

export interface AnalyticsDailyPoint {
  date: string;
  label: string;
  presentCount: number;
  onTimeCount: number;
  lateCount: number;
  absentCount: number;
  totalLateMinutes: number;
  totalDeductions: number;
  totalNetEarnings: number;
  attendanceRate: number;
}

export interface AnalyticsRosterEntry {
  employeeId: string;
  code: string;
  fullName: string;
  shiftName: string;
  status: "ON_TIME" | "LATE" | "ABSENT" | "CHECKED_IN" | "EXCEPTION";
  checkInTime: string | null;
  checkOutTime: string | null;
  lateMinutes: number;
  lateDeduction: number;
}

export interface AttendanceAnalyticsResponse {
  success: boolean;
  range: string;
  summary: {
    totalActiveEmployees: number;
    presentToday: number;
    onTimeToday: number;
    lateToday: number;
    absentToday: number;
    averageAttendanceRate: number;
    totalLateMinutesInRange: number;
    totalDeductionsInRange: number;
  };
  dailySeries: AnalyticsDailyPoint[];
  todayRoster?: AnalyticsRosterEntry[];
}

export interface PayrollAdjustmentItem {
  id: string;
  amount: number;
  reason: string;
  createdAt?: string;
}

export interface PayrollSummaryItem {
  employeeId: string;
  code: string;
  fullName: string;
  position?: string | null;
  bankAccount?: string | null;
  salaryType?: SalaryType;
  hourlyRate?: number | null;
  dailySalary: number;
  shift?: {
    startTime: string;
    endTime: string;
    isOvernight: boolean;
  } | null;
  completedDays: number;
  totalLateMinutes: number;
  lateArrivalCount: number;
  totalLateDeductions: number;
  adjustmentsTotal?: number;
  adjustments?: PayrollAdjustmentItem[];
  grossEarnings: number;
  netEarnings: number;
}

export interface PayrollResponse {
  year: number;
  month: number;
  monthStr: string;
  isFinalized: boolean;
  finalizedAt?: string | null;
  summaries: PayrollSummaryItem[];
}

export interface LocalNetworkInfo {
  localLanIp?: string | null;
  connectionType: "wifi" | "ethernet" | "unknown";
  interfaceName?: string | null;
  wifiSsid?: string | null;
  wifiBssid?: string | null;
  wifiBssids?: string[];
  gatewayIp?: string | null;
  gatewayMac?: string | null;
  wifiErrorHint?: string | null;
}

export type AdminRole =
  | "OWNER"
  | "ORG_MANAGER"
  | "REGIONAL_MANAGER"
  | "BRANCH_MANAGER"
  | "SUPERVISOR";

export type AdminScopeType = "ORGANIZATION" | "SELECTED_BRANCHES" | "SINGLE_BRANCH";

export interface AdminAccessInfo {
  userId: string;
  role: AdminRole;
  scopeType: AdminScopeType;
  permissions: string[];
  branchIds: string[] | null;
  isOwner: boolean;
  isPlatformOwner: boolean;
  tenantType: "PLATFORM_OWNER" | "PARTNER" | "STANDARD";
  licenseStatus: "ACTIVE" | "SUSPENDED" | "EXPIRED";
  partnerStatus: "NONE" | "ACTIVE" | "SUSPENDED" | "REVOKED" | "EXPIRED";
  planCode: string;
  maxEmployees: number;
  licenseExpiresAt: string | null;
}

export interface BranchItem {
  id: string;
  name: string;
  code: string;
  address?: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt?: string;
  officeConfigs?: Array<{
    id: string;
    officeName: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    enforceGeofence: boolean;
  }>;
  _count?: {
    employees: number;
    adminScopes: number;
  };
}

export interface DelegatedAdminItem {
  id: string;
  userId: string;
  email: string;
  username: string;
  userStatus: string;
  role: AdminRole;
  scopeType: AdminScopeType;
  permissions: string[];
  status: "ACTIVE" | "SUSPENDED" | "REVOKED";
  branchIds: string[];
  branches: Array<{ id: string; name: string; code: string }>;
  createdAt: string;
}

export interface OwnerAccountItem {
  id: string;
  email: string;
  username: string;
  role: string;
  status: string;
  createdAt: string;
}

export interface PartnerLicenseSummary {
  id: string;
  codePrefix: string;
  status: string;
  unlimited?: boolean;
  maxSubTenants: number | null;
  usedSubTenants: number;
  remainingSubTenants: number | null;
  maxSeatPool: number | null;
  allocatedSeats: number;
  remainingSeatPool: number | null;
  expiresAt: string | null;
  activatedAt: string | null;
}

export interface TenantLicenseKeyItem {
  id: string;
  keyPrefix: string;
  label?: string | null;
  targetTenantType: "STANDARD" | "PARTNER" | "PLATFORM_OWNER";
  planCode: string;
  maxEmployees: number;
  partnerMaxSubTenants?: number | null;
  partnerMaxSeatPool?: number | null;
  durationDays: number;
  status: "AVAILABLE" | "REDEEMED" | "REVOKED" | "EXPIRED";
  redeemedByOrgId?: string | null;
  redeemedByEmail?: string | null;
  redeemedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface SubTenantSummary {
  id: string;
  name: string;
  slug: string;
  tenantType?: "PLATFORM_OWNER" | "PARTNER" | "STANDARD";
  planCode: string;
  maxEmployees: number;
  licenseStatus: "ACTIVE" | "SUSPENDED" | "EXPIRED";
  licenseExpiresAt: string | null;
  createdAt: string;
}

export interface FranchiseNetworkItem {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  createdAt: string;
  members: Array<{
    id: string;
    organizationId: string;
    organizationName: string;
    locationLabel?: string | null;
    status: string;
    shareAggregateMetrics: boolean;
    joinedAt: string;
  }>;
}

export interface FranchiseJoinedItem {
  id: string;
  networkId: string;
  networkName: string;
  networkCode: string;
  description?: string | null;
  status: string;
  shareAggregateMetrics: boolean;
  joinedAt: string;
}

export interface FranchiseReportOutlet {
  organizationId: string;
  name: string;
  locationLabel?: string | null;
  activeBranches: number;
  activeHeadcount: number;
  presentToday: number;
  lateToday: number;
  attendanceRatePercent: number;
}

export interface FranchiseReportResponse {
  network: { id: string; name: string; code: string };
  privacyMode: "AGGREGATE_ONLY";
  summary: {
    totalOutlets: number;
    consentedOutlets: number;
    totalHeadcount: number;
    totalPresentToday: number;
    totalLateToday: number;
    averageAttendanceRatePercent: number;
  };
  outlets: FranchiseReportOutlet[];
}

export interface OfficeConfig {
  id: string;
  officeName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  officePublicIp?: string | null;
  officeWifiBssids?: string | null;
  allowBssidFallback?: boolean;
  autoSyncIp?: boolean;
  enforceWifiIp: boolean;
  enforceGeofence: boolean;
  maxGpsAccuracy: number;
  updatedAt?: string;
}

export interface AuditLogItem {
  id: string;
  timestamp: string;
  actorId: string;
  actorRole: string;
  actorName: string;
  action: string;
  targetEntity: string;
  targetId?: string | null;
  reason?: string | null;
  ipAddress?: string | null;
  newValues?: string | null;
}

export interface AuditHealthResponse {
  healthy: boolean;
  chainValid?: boolean;
  pendingOutboxCount?: number;
  lastFlushedAt?: string | null;
}

export interface QrChallengeResponse {
  id: string;
  token: string;
  issuedAt: string;
  expiresAt: string;
  qrDataUrl?: string;
  consumed: boolean;
  serverTime: string;
}

export type UpdateChannel = "stable" | "beta";

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  channel?: UpdateChannel;
  version?: string | null;
  notes?: string | null;
  pubDate?: string | null;
  releaseUrl?: string | null;
  canAutoInstall?: boolean;
}

export interface UpdateProgress {
  downloaded: number;
  total?: number | null;
}
