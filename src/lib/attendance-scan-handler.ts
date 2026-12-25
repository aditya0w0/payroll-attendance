import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { validateAndConsumeQRToken } from "@/lib/qr";
import {
  BUSINESS_TIMEZONE,
  determineActiveShiftDate,
  computeShiftDurationMinutes,
  computeShiftTimestamps,
  formatJakartaDateTime,
  formatJakartaTime,
  subtractCalendarDay,
} from "@/lib/timezone";
import {
  calculateEarlyCheckOutDeduction,
  calculateLateDeduction,
  resolveShiftGrossSalary,
} from "@/lib/payroll";
import { recordAuditLog, recordTransactionalAuditLog } from "@/lib/audit";
import { calculateHaversineDistance } from "@/lib/geo";
import { extractTrustedClientIp } from "@/lib/client-ip";
import { normalizeBssid, normalizeIpEntry, parseBssidList, parseIpList } from "@/lib/wifi-bssid";
import { checkOrganizationLicense } from "@/lib/rbac";

const scanPayloadSchema = z
  .object({
    token: z.string().optional(),
    qrToken: z.string().optional(),
    deviceFingerprint: z.string().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    accuracy: z.number().nullable().optional(),
    isMockLocation: z.boolean().optional(),
    wifiBssid: z.string().nullable().optional(),
    wifiSsid: z.string().nullable().optional(),
    localLanIp: z.string().nullable().optional(),
    clientPlatform: z.enum(["FLUTTER_NATIVE", "WEB_PWA"]).optional(),
    forceEarlyCheckout: z.boolean().optional(),
    earlyCheckoutReason: z.string().optional(),
    earlyCheckoutApproved: z.boolean().optional(),
    timezoneSource: z.enum(["INTERNET", "LOCAL_FALLBACK"]).optional(),
    clientTimezone: z.string().optional(),
  })
  .refine((data) => Boolean(data.token || data.qrToken), {
    message: "QR token is required (token or qrToken)",
  });

/**
 * Authoritative Attendance Scan & Anti-Cheat Verification Handler
 * Enforces Dual Geofence (GPS Haversine), Office WiFi IP Verification,
 * Single-Device Binding, and 15-second Single-Use Dynamic QR Token Burn.
 */
async function assertPayrollPeriodUnlocked(
  tx: any,
  organizationId: string | null,
  shiftDate: string
): Promise<void> {
  if (!organizationId) return;
  const [yearStr, monthStr] = shiftDate.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  if (isNaN(year) || isNaN(month)) return;

  if (typeof tx.$executeRaw === "function") {
    const lockKey = `payroll:${organizationId}:${year}:${month}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
  }
  if (tx.payrollPeriod && typeof tx.payrollPeriod.findFirst === "function") {
    const finalizedPeriod = await tx.payrollPeriod.findFirst({
      where: { organizationId, year, month },
      select: { status: true },
    });
    if (finalizedPeriod?.status === "FINALIZED") {
      throw new Error("PAYROLL_PERIOD_FINALIZED");
    }
  }
}

export async function handleAttendanceScan(req: Request) {
  try {
    const current = await getCurrentUser(req);
    if (!current) {
      return NextResponse.json({ error: "Sesi belum masuk. Silakan login kembali.", code: "UNAUTHENTICATED" }, { status: 401 });
    }

    const { user } = current;
    if (user.role !== "EMPLOYEE" || !user.employeeProfile) {
      return NextResponse.json(
        { error: "Hanya karyawan terdaftar yang dapat melakukan presensi.", code: "EMPLOYEE_ONLY" },
        { status: 403 }
      );
    }

    const licenseCheck = await checkOrganizationLicense(user.organizationId);
    if (!licenseCheck.ok) {
      return NextResponse.json(
        { error: licenseCheck.message, code: `LICENSE_${licenseCheck.status}` },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const parseRes = scanPayloadSchema.safeParse(body);
    if (!parseRes.success) {
      return NextResponse.json(
        { error: "Data pindaian QR tidak valid.", code: "INVALID_SCAN_PAYLOAD", details: parseRes.error.flatten() },
        { status: 400 }
      );
    }

    let token = (parseRes.data.token || parseRes.data.qrToken)!.trim();
    if (
      (token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'"))
    ) {
      token = token.slice(1, -1).trim();
    }
    if (token.startsWith("{") && (token.includes('"t"') || token.includes("'t'"))) {
      try {
        const parsed = JSON.parse(token);
        if (parsed && typeof parsed.t === "string" && parsed.t.trim().length > 0) {
          token = parsed.t.trim();
        }
      } catch {}
    }
    const {
      deviceFingerprint,
      latitude,
      longitude,
      accuracy,
      isMockLocation,
      wifiBssid,
      wifiSsid,
      localLanIp,
      clientPlatform,
    } = parseRes.data;

    // 1. Extract Trusted Client Network IP (defends against forged X-Forwarded-For headers)
    const clientIp = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || "Unknown Device";
    const employee = user.employeeProfile;
    const employeeOrgId = employee.organizationId ?? user.organizationId ?? null;

    const cleanFp = deviceFingerprint?.trim() || "";
    const shift = employee.shift;
    const rawShiftEarlyWindow = (shift as { earlyCheckInMinutes?: number | null }).earlyCheckInMinutes;
    const shiftEarlyWindow =
      typeof rawShiftEarlyWindow === "number" && Number.isFinite(rawShiftEarlyWindow)
        ? Math.max(0, Math.min(240, Math.round(rawShiftEarlyWindow)))
        : 60;
    const now = new Date();
    const defaultShiftDate = determineActiveShiftDate(
      now,
      shift.startTime,
      shift.endTime,
      shift.isOvernight,
      BUSINESS_TIMEZONE,
      shiftEarlyWindow
    );
    const defaultYesterdayShiftDate = subtractCalendarDay(defaultShiftDate);

    const employeeBranchId =
      (employee as { branchId?: string | null }).branchId ?? null;

    // 2. Single-Wave Parallel Prefetch (1 RTT): office config, org timezone, buddy-punch check,
    //    and today + yesterday attendance records in WIB (re-queried only for non-WIB midnight edge)
    const [officeConfig, orgRecord, otherDeviceOwner, prefetchedToday, prefetchedYesterday] =
      await Promise.all([
        employeeOrgId
          ? (async () => {
              if (employeeBranchId) {
                const [branchCfg, orgWideCfg] = await Promise.all([
                  prisma.officeConfig.findFirst({
                    where: { organizationId: employeeOrgId, branchId: employeeBranchId },
                    orderBy: { updatedAt: "desc" },
                  }),
                  prisma.officeConfig.findFirst({
                    where: { organizationId: employeeOrgId, branchId: null },
                    orderBy: { updatedAt: "desc" },
                  }),
                ]);
                if (branchCfg && orgWideCfg) {
                  const branchTs = branchCfg.updatedAt ? new Date(branchCfg.updatedAt).getTime() : 0;
                  const orgTs = orgWideCfg.updatedAt ? new Date(orgWideCfg.updatedAt).getTime() : 0;
                  return orgTs > branchTs ? orgWideCfg : branchCfg;
                }
                if (branchCfg ?? orgWideCfg) {
                  return branchCfg ?? orgWideCfg;
                }
                return prisma.officeConfig.findFirst({
                  where: { organizationId: employeeOrgId },
                  orderBy: { updatedAt: "desc" },
                });
              }
              return prisma.officeConfig.findFirst({
                where: { organizationId: employeeOrgId },
                orderBy: { updatedAt: "desc" },
              });
            })()
          : Promise.resolve(null),
        employeeOrgId && prisma.organization && typeof prisma.organization.findUnique === "function"
          ? prisma.organization.findUnique({
              where: { id: employeeOrgId },
              select: { timezone: true },
            })
          : Promise.resolve(null),
        user.role === "EMPLOYEE" &&
        cleanFp &&
        typeof prisma.deviceRegistration?.findFirst === "function"
          ? prisma.deviceRegistration.findFirst({
              where: {
                deviceFingerprint: cleanFp,
                isActive: true,
                userId: { not: user.id },
              },
              select: { userId: true, deviceName: true },
            })
          : Promise.resolve(null),
        prisma.attendanceRecord.findUnique({
          where: {
            employeeId_shiftDate: {
              employeeId: employee.id,
              shiftDate: defaultShiftDate,
            },
          },
        }),
        prisma.attendanceRecord.findUnique({
          where: {
            employeeId_shiftDate: {
              employeeId: employee.id,
              shiftDate: defaultYesterdayShiftDate,
            },
          },
        }),
      ]);

    const activeConfig = officeConfig || {
      officeName: "Kantor Utama",
      latitude: 0,
      longitude: 0,
      radiusMeters: 50,
      officePublicIp: "127.0.0.1",
      officeWifiBssids: null,
      allowBssidFallback: true,
      enforceWifiIp: false,
      enforceGeofence: true,
      maxGpsAccuracy: 80,
    };

    // 3. Office Network Verification:
    //    Priority 1: Server-verified Public WAN IP (works on both Ethernet LAN Kiosk + Wi-Fi, Native & Legacy PWA)
    //    Priority 2: Native Hardware Wi-Fi BSSID Fallback (Flutter app when dynamic ISP WAN IP rotates)
    const allowedOfficeIps = parseIpList(activeConfig.officePublicIp);
    const normalizedClientIp = normalizeIpEntry(clientIp);
    const isWanIpMatched = Boolean(
      allowedOfficeIps.length > 0 &&
        normalizedClientIp &&
        allowedOfficeIps.includes(normalizedClientIp)
    );

    const allowBssidFallback = activeConfig.allowBssidFallback !== false;
    const allowedOfficeBssids = parseBssidList(activeConfig.officeWifiBssids);
    const normalizedClientBssid = normalizeBssid(wifiBssid);
    const isBssidMatched = Boolean(
      allowBssidFallback &&
        allowedOfficeBssids.length > 0 &&
        normalizedClientBssid &&
        allowedOfficeBssids.includes(normalizedClientBssid)
    );

    const isWifiMatched = isWanIpMatched || isBssidMatched;
    const wifiVerificationMethod: "WAN_IP" | "WIFI_BSSID_FALLBACK" | "NOT_ENFORCED" =
      !activeConfig.enforceWifiIp
        ? isWanIpMatched
          ? "WAN_IP"
          : isBssidMatched
          ? "WIFI_BSSID_FALLBACK"
          : "NOT_ENFORCED"
        : isWanIpMatched
        ? "WAN_IP"
        : isBssidMatched
        ? "WIFI_BSSID_FALLBACK"
        : "NOT_ENFORCED";

    if (activeConfig.enforceWifiIp) {
      const hasAnyNetworkAnchor =
        allowedOfficeIps.length > 0 || (allowBssidFallback && allowedOfficeBssids.length > 0);
      if (!hasAnyNetworkAnchor) {
        return NextResponse.json(
          {
            error: "IP WiFi atau BSSID kantor belum dikonfigurasi oleh Owner. Hubungi atasan untuk mengaktifkan jaringan kantor.",
            code: "WIFI_NOT_CONFIGURED",
          },
          { status: 403 }
        );
      }
      if (!isWifiMatched) {
        const bssidFallbackConfigured = Boolean(
          allowBssidFallback && allowedOfficeBssids.length > 0
        );
        return NextResponse.json(
          {
            error:
              bssidFallbackConfigured && !normalizedClientBssid
                ? "Perangkat wajib terhubung ke WiFi kantor (gunakan aplikasi Zulkan Native agar verifikasi hardware BSSID aktif)."
                : "Perangkat wajib terhubung ke jaringan WiFi kantor untuk presensi.",
            code: "WIFI_IP_MISMATCH",
            clientIp,
            detectedBssid: normalizedClientBssid,
            bssidFallbackConfigured,
          },
          { status: 403 }
        );
      }

      if (!isWanIpMatched && isBssidMatched) {
        await recordAuditLog({
          organizationId: employeeOrgId,
          actorId: user.id,
          actorRole: "EMPLOYEE",
          actorName: employee.fullName,
          action: "WIFI_BSSID_FALLBACK_USED",
          targetEntity: "ATTENDANCE_SECURITY",
          targetId: user.id,
          newValues: {
            clientIp,
            allowedOfficeIps,
            matchedBssid: normalizedClientBssid,
            wifiSsid: wifiSsid?.trim() || null,
            localLanIp: localLanIp?.trim() || null,
            clientPlatform: clientPlatform || "FLUTTER_NATIVE",
          },
          ipAddress: clientIp,
          userAgent,
          reason: `Dynamic ISP WAN IP changed (${clientIp}); scan verified via authorized native Wi-Fi hardware BSSID (${normalizedClientBssid}).`,
        });
      }
    }

    // 4. Strict GPS Geofence & Anti-Fake-GPS Verification (if enforceGeofence == true)
    let distanceMeters: number | null = null;
    if (activeConfig.enforceGeofence) {
      const hasConfiguredOfficePin = Boolean(
        officeConfig &&
          typeof activeConfig.latitude === "number" &&
          typeof activeConfig.longitude === "number" &&
          Number.isFinite(activeConfig.latitude) &&
          Number.isFinite(activeConfig.longitude) &&
          Math.abs(activeConfig.latitude) <= 90 &&
          Math.abs(activeConfig.longitude) <= 180 &&
          !(Math.abs(activeConfig.latitude) < 0.0001 && Math.abs(activeConfig.longitude) < 0.0001)
      );
      if (!hasConfiguredOfficePin) {
        return NextResponse.json(
          {
            error:
              "Lokasi kantor belum dikonfigurasi oleh Owner. Hubungi atasan untuk menentukan titik lokasi kantor di pengaturan Admin.",
            code: "OFFICE_LOCATION_NOT_CONFIGURED",
          },
          { status: 403 }
        );
      }

      if (
        typeof latitude !== "number" ||
        typeof longitude !== "number" ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
      ) {
        return NextResponse.json(
          {
            error: "Koordinat lokasi GPS wajib disertakan saat melakukan presensi.",
            code: "GPS_REQUIRED",
          },
          { status: 400 }
        );
      }

      const outOfRange = Math.abs(latitude) > 90 || Math.abs(longitude) > 180;
      const isNullIsland = Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001;
      const isSyntheticAccuracy =
        typeof accuracy !== "number" || !Number.isFinite(accuracy) || accuracy < 0.5;
      const isExactPinCopy =
        !isWifiMatched &&
        Math.abs(latitude - activeConfig.latitude) < 1e-7 &&
        Math.abs(longitude - activeConfig.longitude) < 1e-7;

      if (isMockLocation || outOfRange || isNullIsland || isSyntheticAccuracy || isExactPinCopy) {
        const spoofReason = isMockLocation
          ? "Client device reported Mock Location / Fake GPS provider active."
          : outOfRange || isNullIsland
          ? `Invalid or Null Island GPS coordinates submitted (${latitude}, ${longitude}).`
          : isExactPinCopy
          ? "Coordinates identically matched the stored office pin to 6+ decimals (synthetic pin-copy spoofing)."
          : `Missing or synthetic sub-meter GPS accuracy (${accuracy ?? "omitted"}m) typical of Fake GPS tools.`;

        await recordAuditLog({
          organizationId: employeeOrgId,
          actorId: user.id,
          actorRole: "EMPLOYEE",
          actorName: employee.fullName,
          action: "CHEATING_ALERT_GPS_SPOOFING",
          targetEntity: "ATTENDANCE_SECURITY",
          targetId: user.id,
          newValues: {
            latitude,
            longitude,
            accuracy: accuracy ?? null,
            isMockLocation: Boolean(isMockLocation),
            reason: spoofReason,
          },
          ipAddress: clientIp,
          userAgent,
          reason: `Security Alert: Suspected Fake GPS / Mock Location blocked. ${spoofReason}`,
        });

        return NextResponse.json(
          {
            error:
              "Lokasi GPS terdeteksi tidak valid atau menggunakan aplikasi Fake GPS. Matikan Mock Location lalu coba lagi.",
            code: "GPS_SPOOFING_DETECTED",
            cheatingDetected: true,
          },
          { status: 403 }
        );
      }

      // Indoor Ruko Fallback (WiFi Priority Balancing):
      // When an employee is genuinely inside the office and satellites cannot penetrate the roof:
      // If the device is verified on the office WiFi network (WAN IP or hardware BSSID match),
      // tolerate up to 150m GPS accuracy and 50m measurement uncertainty buffer.
      // Otherwise keep the strict configured maxGpsAccuracy (default: 80m) and 25m buffer.
      const maxAllowedAccuracy = isWifiMatched
        ? Math.max(activeConfig.maxGpsAccuracy, 150)
        : activeConfig.maxGpsAccuracy;

      // GPS Spoofing & Cell Tower Guard: Check accuracy threshold
      if (typeof accuracy === "number" && accuracy > maxAllowedAccuracy) {
        return NextResponse.json(
          {
            error: `Sinyal GPS belum akurat (±${Math.round(accuracy)}m, batas maksimal ${maxAllowedAccuracy}m). Tunggu beberapa detik hingga sinyal GPS presisi terkunci.`,
            code: "GPS_LOW_ACCURACY",
            accuracy,
            maxAllowedAccuracy,
            wifiValidated: isWifiMatched,
          },
          { status: 403 }
        );
      }

      distanceMeters = calculateHaversineDistance(
        latitude,
        longitude,
        activeConfig.latitude,
        activeConfig.longitude
      );

      // Account for standard GPS measurement uncertainty (up to 50% of reported accuracy, capped at 25m or 50m if WiFi verified)
      // This prevents false rejections when employees are inside the building or under concrete roofs
      const maxBuffer = isWifiMatched ? 50 : 25;
      const measurementBuffer = Math.min(Math.max(0, (accuracy || 0) * 0.5), maxBuffer);
      const effectiveDistance = Math.max(0, distanceMeters - measurementBuffer);

      if (
        !Number.isFinite(distanceMeters) ||
        !Number.isFinite(effectiveDistance) ||
        effectiveDistance > activeConfig.radiusMeters
      ) {
        return NextResponse.json(
          {
            error: `Lokasi Anda terdeteksi ${distanceMeters}m dari titik kantor (batas ${activeConfig.radiusMeters}m, akurasi GPS ±${Math.round(accuracy || 0)}m). Pastikan GPS presisi aktif atau periksa pin kantor di Admin.`,
            code: "GEO_OUT_OF_BOUNDS",
            distance: distanceMeters,
            effectiveDistance,
            accuracy: accuracy ?? null,
            maxRadius: activeConfig.radiusMeters,
          },
          { status: 403 }
        );
      }
    }

    // 5. Single-Device Security Verification & Cheating Flagging
    if (user.role === "EMPLOYEE") {
      if (!user.deviceRegistration || !user.deviceRegistration.isActive) {
        return NextResponse.json(
          {
            error: "DEVICE_NOT_AUTHORIZED",
            code: "DEVICE_NOT_AUTHORIZED",
            message:
              "Presensi ditolak: Akun belum terikat pada perangkat resmi. Silakan login ulang untuk mendaftarkan perangkat Anda.",
          },
          { status: 403 }
        );
      }

      const regFp = user.deviceRegistration.deviceFingerprint;
      if (regFp && (!cleanFp || regFp !== cleanFp)) {
        await recordAuditLog({
          organizationId: employeeOrgId,
          actorId: user.id,
          actorRole: "EMPLOYEE",
          actorName: employee.fullName,
          action: "CHEATING_ALERT_DEVICE_MISMATCH",
          targetEntity: "ATTENDANCE_SECURITY",
          targetId: user.id,
          newValues: {
            registeredDevice: user.deviceRegistration.deviceName,
            registeredFingerprint: regFp,
            attemptedFingerprint: cleanFp || "[MISSING]",
            incident: !cleanFp
              ? "Submitted attendance scan without required device fingerprint (bypass attempt)."
              : "Attempted to scan attendance from an unauthorized, unapproved device terminal.",
          },
          ipAddress: clientIp,
          userAgent,
          reason: "Security Alert: Employee attempted to bypass device binding and punch from an unauthorized terminal.",
        });

        return NextResponse.json(
          {
            error: "DEVICE_MISMATCH",
            code: "DEVICE_MISMATCH",
            message:
              "Presensi ditolak: Anda hanya dapat absen dari perangkat terdaftar milik Anda. Insiden ini telah dilaporkan ke Owner.",
          },
          { status: 403 }
        );
      }

      // Buddy-Punching Defense: Reject if this device fingerprint is actively bound to another employee
      if (otherDeviceOwner) {
        await recordAuditLog({
          organizationId: employeeOrgId,
          actorId: user.id,
          actorRole: "EMPLOYEE",
          actorName: employee.fullName,
          action: "CHEATING_ALERT_BUDDY_PUNCH",
          targetEntity: "ATTENDANCE_SECURITY",
          targetId: user.id,
          newValues: {
            attemptedFingerprint: cleanFp,
            boundToOtherUserId: otherDeviceOwner.userId,
            boundDeviceName: otherDeviceOwner.deviceName,
            incident: "Attempted to scan attendance using another employee's bound mobile device.",
          },
          ipAddress: clientIp,
          userAgent,
          reason: "Security Alert: Suspected buddy-punching detected on a device already bound to another employee.",
        });

        return NextResponse.json(
          {
            error: "SHARED_DEVICE_BLOCKED",
            code: "SHARED_DEVICE_BLOCKED",
            message:
              "Presensi ditolak: Perangkat ini sudah terdaftar untuk akun karyawan lain. Insiden ini telah dilaporkan ke Owner.",
            cheatingDetected: true,
          },
          { status: 403 }
        );
      }

      // If registered device has no fingerprint stored yet (bound via passkey), bind it and keep session in sync
      if (!regFp && cleanFp) {
        await prisma.$transaction(async (tx) => {
          await tx.deviceRegistration.update({
            where: { id: user.deviceRegistration!.id },
            data: { deviceFingerprint: cleanFp },
          });
          if (current.sessionToken) {
            await tx.session.updateMany({
              where: { sessionToken: current.sessionToken },
              data: { deviceFingerprint: cleanFp },
            });
          }
        });
      }
    }

    const orgTimeZone = orgRecord?.timezone || BUSINESS_TIMEZONE;
    const tzLabel =
      orgTimeZone === "Asia/Jakarta"
        ? "WIB"
        : orgTimeZone === "Asia/Makassar"
        ? "WITA"
        : orgTimeZone === "Asia/Jayapura"
        ? "WIT"
        : orgTimeZone;

    // 6. Determine Active Shift Date in the organization's timezone (with past-midnight overtime checkout support)
    let shiftDate = determineActiveShiftDate(
      now,
      shift.startTime,
      shift.endTime,
      shift.isOvernight,
      orgTimeZone,
      shiftEarlyWindow
    );
    const yesterdayShiftDate = subtractCalendarDay(shiftDate);

    // 7. Reuse Wave 1 prefetched records when shiftDate matches WIB (99% case = 0 extra RTT);
    //    only re-query if a non-WIB workspace (WITA/WIT) crosses midnight into a different date.
    const [todayRecord, openYesterday] =
      shiftDate === defaultShiftDate
        ? [prefetchedToday, prefetchedYesterday]
        : await Promise.all([
            prisma.attendanceRecord.findUnique({
              where: {
                employeeId_shiftDate: {
                  employeeId: employee.id,
                  shiftDate,
                },
              },
            }),
            prisma.attendanceRecord.findUnique({
              where: {
                employeeId_shiftDate: {
                  employeeId: employee.id,
                  shiftDate: yesterdayShiftDate,
                },
              },
            }),
          ]);

    let existingRecord = todayRecord;
    // Past-midnight overtime guard: if no record today, check if yesterday still has an open CHECKED_IN shift within 18h
    if (
      !existingRecord &&
      openYesterday &&
      openYesterday.status === "CHECKED_IN" &&
      now.getTime() - new Date(openYesterday.checkInTime).getTime() <= 18 * 60 * 60 * 1000
    ) {
      existingRecord = openYesterday;
      shiftDate = yesterdayShiftDate;
    }

    const { scheduledStart, scheduledEnd } = computeShiftTimestamps(
      shiftDate,
      shift.startTime,
      shift.endTime,
      shift.isOvernight,
      orgTimeZone
    );

    // CASE C: Shift already completed or flagged EXCEPTION -> Reject without burning QR token
    if (
      existingRecord &&
      (existingRecord.status === "COMPLETED" ||
        existingRecord.status === "LATE_COMPLETED" ||
        existingRecord.status === "EXCEPTION")
    ) {
      return NextResponse.json(
        {
          error:
            existingRecord.status === "EXCEPTION"
              ? "Shift hari ini berstatus Exception dan menunggu peninjauan Owner."
              : "Shift Anda hari ini sudah selesai (Check-In & Check-Out tercatat).",
          code: existingRecord.status === "EXCEPTION" ? "SHIFT_EXCEPTION_LOCKED" : "SHIFT_ALREADY_COMPLETED",
          shiftDate,
          checkInTime: existingRecord.checkInTime,
          checkOutTime: existingRecord.checkOutTime,
        },
        { status: 409 }
      );
    }

    // CASE A Check-In Window Guard: Reject check-in before the configured early check-in window
    // or after the shift has already ended, without burning the single-use QR token.
    if (!existingRecord) {
      const rawEarlyWindow = (shift as { earlyCheckInMinutes?: number | null }).earlyCheckInMinutes;
      const earlyCheckInMinutes =
        typeof rawEarlyWindow === "number" && Number.isFinite(rawEarlyWindow)
          ? Math.max(0, Math.min(240, Math.round(rawEarlyWindow)))
          : 60;
      const earliestCheckInTime = new Date(scheduledStart.getTime() - earlyCheckInMinutes * 60_000);

      if (now.getTime() < earliestCheckInTime.getTime()) {
        const minutesUntilOpen = Math.max(
          1,
          Math.ceil((earliestCheckInTime.getTime() - now.getTime()) / 60_000)
        );
        const startHm = formatJakartaTime(scheduledStart, false, orgTimeZone);
        const openHm = formatJakartaTime(earliestCheckInTime, false, orgTimeZone);
        const waitText =
          minutesUntilOpen >= 60
            ? `${Math.floor(minutesUntilOpen / 60)}j ${minutesUntilOpen % 60 ? `${minutesUntilOpen % 60}m` : ""}`.trim()
            : `${minutesUntilOpen} menit`;

        return NextResponse.json(
          {
            error: `Presensi masuk belum dibuka. Shift mulai pukul ${startHm} ${tzLabel} — absen masuk dibuka pukul ${openHm} ${tzLabel} (${waitText} lagi).`,
            code: "EARLY_CHECKIN_RESTRICTED",
            scheduledStartTime: startHm,
            earliestCheckInTime: openHm,
            earlyCheckInMinutes,
            minutesUntilOpen,
          },
          { status: 403 }
        );
      }

      if (now.getTime() >= scheduledEnd.getTime()) {
        const endHm = formatJakartaTime(scheduledEnd, false, orgTimeZone);
        return NextResponse.json(
          {
            error: `Shift hari ini sudah berakhir pada pukul ${endHm} ${tzLabel}. Presensi masuk tidak dapat dilakukan setelah shift selesai.`,
            code: "SHIFT_WINDOW_CLOSED",
            scheduledEndTime: endHm,
          },
          { status: 403 }
        );
      }
    }

    // CASE B Double-Scan Cooldown Guard: Check if less than 60s since Check-In -> Reject without burning QR token
    if (existingRecord && existingRecord.status === "CHECKED_IN") {
      const bypassCooldown =
        process.env.NODE_ENV !== "production" &&
        req.headers.get("x-test-bypass-cooldown") === "true";
      const msSinceCheckIn = now.getTime() - new Date(existingRecord.checkInTime).getTime();
      if (!bypassCooldown && msSinceCheckIn < 60_000) {
        return NextResponse.json(
          {
            error: "Anda baru saja melakukan Check-In. Tunggu minimal 1 menit sebelum Check-Out.",
            code: "SCAN_COOLDOWN_ACTIVE",
            secondsRemaining: Math.ceil((60_000 - msSinceCheckIn) / 1000),
          },
          { status: 429 }
        );
      }

      // Impossible Travel / Teleportation Guard between Check-In & Check-Out GPS (only when GPS geofence is enforced)
      if (
        activeConfig.enforceGeofence &&
        typeof latitude === "number" &&
        typeof longitude === "number" &&
        typeof existingRecord.checkInLatitude === "number" &&
        typeof existingRecord.checkInLongitude === "number" &&
        msSinceCheckIn >= 5_000
      ) {
        const jumpMeters = calculateHaversineDistance(
          existingRecord.checkInLatitude,
          existingRecord.checkInLongitude,
          latitude,
          longitude
        );
        const speedKmh = (jumpMeters / 1000) / (msSinceCheckIn / 3_600_000);
        if (jumpMeters > 500 && speedKmh > 180) {
          await recordAuditLog({
            organizationId: employeeOrgId,
            actorId: user.id,
            actorRole: "EMPLOYEE",
            actorName: employee.fullName,
            action: "CHEATING_ALERT_GPS_SPOOFING",
            targetEntity: "ATTENDANCE_SECURITY",
            targetId: existingRecord.id,
            newValues: {
              jumpMeters,
              speedKmh: Math.round(speedKmh),
              checkInCoords: [existingRecord.checkInLatitude, existingRecord.checkInLongitude],
              checkOutCoords: [latitude, longitude],
            },
            ipAddress: clientIp,
            userAgent,
            reason: `Security Alert: Impossible GPS travel detected (${jumpMeters}m at ~${Math.round(speedKmh)} km/h).`,
          });

          return NextResponse.json(
            {
              error: "Anomali perpindahan lokasi GPS terdeteksi. Presensi ditolak dan dilaporkan ke Owner.",
              code: "IMPOSSIBLE_TRAVEL",
              cheatingDetected: true,
            },
            { status: 403 }
          );
        }
      }
    }

    // Early Clock-Out Guard: Check if employee attempts to check out before shift scheduled end time
    let isEarlyCheckOut = false;
    let minutesEarly = 0;
    if (existingRecord && existingRecord.status === "CHECKED_IN") {
      isEarlyCheckOut = now.getTime() < existingRecord.scheduledEndTime.getTime();
      minutesEarly = isEarlyCheckOut
        ? Math.max(1, Math.round((existingRecord.scheduledEndTime.getTime() - now.getTime()) / 60000))
        : 0;

      if (isEarlyCheckOut) {
        if (!parseRes.data.forceEarlyCheckout) {
          const endHm = formatJakartaTime(existingRecord.scheduledEndTime, false, orgTimeZone);
          const remainingText =
            minutesEarly >= 60
              ? `${Math.floor(minutesEarly / 60)}j ${minutesEarly % 60 ? `${minutesEarly % 60}m` : ""}`.trim()
              : `${minutesEarly} menit`;
          return NextResponse.json(
            {
              error: "Shift kerja Anda belum berakhir.",
              code: "EARLY_CHECKOUT_RESTRICTED",
              message: `Shift dijadwalkan selesai pukul ${endHm} ${tzLabel} (${remainingText} lagi). Pulang lebih awal memerlukan alasan dan persetujuan Owner.`,
              scheduledEndTime: endHm,
              minutesEarly,
              checkInTime: existingRecord.checkInTime,
            },
            { status: 403 }
          );
        }

        if (!parseRes.data.earlyCheckoutReason || !parseRes.data.earlyCheckoutReason.trim()) {
          return NextResponse.json(
            {
              error: "Alasan pulang lebih awal wajib diisi.",
              code: "EARLY_CHECKOUT_REASON_REQUIRED",
            },
            { status: 400 }
          );
        }
      }
    }

    // 8. Validate & Atomically Consume Single-Use Dynamic QR Token (15s TTL)
    const qrValidation = await validateAndConsumeQRToken(
      token,
      user.id,
      employee.fullName,
      clientIp,
      userAgent,
      { isWithinGeofenceAndWifi: true, organizationId: employeeOrgId }
    );

    if (!qrValidation.valid) {
      return NextResponse.json(
        {
          error: qrValidation.error,
          code: qrValidation.code,
          cheatingDetected: qrValidation.cheatingDetected,
          cheatingType: qrValidation.cheatingType,
        },
        { status: qrValidation.statusCode || 400 }
      );
    }

    // =========================================================================
    // CASE B: CHECK-OUT (Absen Pulang)
    // =========================================================================
    if (existingRecord && existingRecord.status === "CHECKED_IN") {
      const policyConfig = JSON.parse(existingRecord.deductionPolicySnapshot);
      const isLateWaived = Boolean(policyConfig?.lateDeductionWaived);
      const rawLateCalc = calculateLateDeduction(
        existingRecord.checkInTime,
        existingRecord.scheduledStartTime,
        existingRecord.dailySalarySnapshot,
        policyConfig,
        shift.gracePeriodMinutes
      );
      const lateCalc = isLateWaived
        ? {
            ...rawLateCalc,
            isLate: false,
            lateMinutes: 0,
            lateDeduction: 0,
            netDailyEarnings: existingRecord.dailySalarySnapshot,
            policyDescription: "Potongan keterlambatan dihapus oleh Owner.",
          }
        : rawLateCalc;
      const earlyCalc = isEarlyCheckOut
        ? calculateEarlyCheckOutDeduction(
            minutesEarly,
            existingRecord.dailySalarySnapshot,
            lateCalc.lateDeduction,
            policyConfig
          )
        : {
            earlyDeduction: 0,
            totalDeduction: lateCalc.lateDeduction,
            netDailyEarnings: lateCalc.netDailyEarnings,
          };

      const finalStatus =
        !isLateWaived && (lateCalc.lateMinutes > 0 || existingRecord.lateMinutes > 0)
          ? "LATE_COMPLETED"
          : "COMPLETED";
      const resolvedLateMinutes = isLateWaived ? 0 : lateCalc.lateMinutes;

      const updatedRecord = await prisma.$transaction(async (tx) => {
        await assertPayrollPeriodUnlocked(tx, employeeOrgId, shiftDate);

        // Concurrency Guard: Atomic transition CHECKED_IN -> COMPLETED/LATE_COMPLETED
        const updateRes = await tx.attendanceRecord.updateMany({
          where: { id: existingRecord.id, status: "CHECKED_IN" },
          data: {
            checkOutTime: now,
            status: finalStatus,
            lateMinutes: resolvedLateMinutes,
            lateDeduction: earlyCalc.totalDeduction,
            netDailyEarnings: earlyCalc.netDailyEarnings,
            checkOutDeviceFingerprint: deviceFingerprint || null,
            checkOutLatitude: latitude ?? null,
            checkOutLongitude: longitude ?? null,
            checkOutDistanceMeters: distanceMeters,
            checkOutClientIp: clientIp,
            isEarlyCheckOut,
            earlyCheckOutMinutes: minutesEarly,
            earlyCheckOutReason: isEarlyCheckOut ? parseRes.data.earlyCheckoutReason?.trim() : null,
            // Never trust client-asserted approval; only Owner can approve early checkout
            earlyCheckOutApproved: false,
            timezoneSource: parseRes.data.timezoneSource || "INTERNET",
            clientTimezone: parseRes.data.clientTimezone || null,
          },
        });

        if (updateRes.count === 0) {
          throw new Error("CONCURRENT_CHECKOUT");
        }

        // Compose updated view directly from authoritative inputs (saves 1 DB RTT inside lock)
        const updated = {
          ...existingRecord,
          checkOutTime: now,
          status: finalStatus,
          lateMinutes: resolvedLateMinutes,
          lateDeduction: earlyCalc.totalDeduction,
          netDailyEarnings: earlyCalc.netDailyEarnings,
          isEarlyCheckOut,
          earlyCheckOutMinutes: minutesEarly,
          earlyCheckOutApproved: false,
        };

        // Record scan log & transactional audit log
        await tx.qRScanLog.create({
          data: {
            challengeId: qrValidation.challengeId!,
            userId: user.id,
            action: "CHECK_OUT",
            scannedAt: now,
          },
        });

        // Transactional Audit Log with ATTENDANCE_CHECKOUT_RECORDED or ATTENDANCE_EARLY_CHECKOUT
        await recordTransactionalAuditLog(tx, {
          actorId: user.id,
          actorRole: "EMPLOYEE",
          actorName: employee.fullName,
          action: isEarlyCheckOut ? "ATTENDANCE_EARLY_CHECKOUT" : "ATTENDANCE_CHECKOUT_RECORDED",
          targetEntity: "ATTENDANCE",
          targetId: updated.id,
          newValues: {
            action: "CHECK_OUT",
            employee: employee.fullName,
            shiftDate,
            checkOutTime: now.toISOString(),
            isEarlyCheckOut,
            earlyCheckOutMinutes: minutesEarly,
            earlyCheckOutReason: isEarlyCheckOut ? parseRes.data.earlyCheckoutReason?.trim() : null,
            earlyCheckOutApproved: false,
            lateMinutes: updated.lateMinutes,
            lateDeduction: updated.lateDeduction,
            netDailyEarnings: updated.netDailyEarnings,
            status: finalStatus,
            clientIp,
            distanceMeters,
            checkOutLatitude: latitude ?? null,
            checkOutLongitude: longitude ?? null,
            checkOutDistanceMeters: distanceMeters,
            checkOutClientIp: clientIp,
            gpsAccuracy: accuracy ?? null,
            wifiMatched: isWifiMatched,
            geofenceMatched: Boolean(activeConfig.enforceGeofence),
            timezoneSource: parseRes.data.timezoneSource || "INTERNET",
            clientTimezone: parseRes.data.clientTimezone || null,
          },
          ipAddress: clientIp,
          userAgent,
          reason: isEarlyCheckOut
            ? `Karyawan pulang ${minutesEarly} menit lebih awal: ${parseRes.data.earlyCheckoutReason} (Menunggu verifikasi atasan)`
            : "Employee completed shift checkout with dual geofence and WiFi verification",
        });

        return updated;
      });

      return NextResponse.json({
        success: true,
        action: "CHECK_OUT",
        status: finalStatus,
        message: "Berhasil Check-Out. Shift selesai.",
        attendance: {
          id: updatedRecord.id,
          shiftName: shift.name,
          shiftDate,
          scheduledCheckIn: formatJakartaDateTime(updatedRecord.scheduledStartTime, orgTimeZone),
          actualCheckIn: formatJakartaDateTime(updatedRecord.checkInTime, orgTimeZone),
          scheduledCheckOut: formatJakartaDateTime(updatedRecord.scheduledEndTime, orgTimeZone),
          actualCheckOut: formatJakartaDateTime(now, orgTimeZone),
          lateMinutes: updatedRecord.lateMinutes,
          dailySalary: updatedRecord.dailySalarySnapshot,
          lateDeduction: updatedRecord.lateDeduction,
          netDailyEarnings: updatedRecord.netDailyEarnings,
          status: finalStatus,
        },
        payslip: {
          employeeName: employee.fullName,
          employeeId: employee.employeeId,
          shiftName: shift.name,
          shiftDate,
          dailySalary: updatedRecord.dailySalarySnapshot,
          scheduledCheckIn: formatJakartaDateTime(updatedRecord.scheduledStartTime, orgTimeZone),
          actualCheckIn: formatJakartaDateTime(updatedRecord.checkInTime, orgTimeZone),
          scheduledCheckOut: formatJakartaDateTime(updatedRecord.scheduledEndTime, orgTimeZone),
          actualCheckOut: formatJakartaDateTime(now, orgTimeZone),
          lateDurationMinutes: updatedRecord.lateMinutes,
          deductionPolicy:
            policyConfig.mode === "PROPORTIONAL_HOURLY"
              ? `Proporsional (Rp${Math.round(policyConfig.employeeHourlyRate || 0).toLocaleString("id-ID")}/jam ÷ 60)`
              : policyConfig.mode === "PER_HOUR"
              ? `Rp${policyConfig.rate.toLocaleString("id-ID")}/jam`
              : `Rp${policyConfig.rate.toLocaleString("id-ID")}/mnt`,
          lateDeduction: updatedRecord.lateDeduction,
          netDailyEarnings: updatedRecord.netDailyEarnings,
          status: finalStatus,
          policyDescription: lateCalc.policyDescription,
        },
        telemetry: {
          clientIp,
          distanceMeters,
          checkOutClientIp: clientIp,
          checkOutDistanceMeters: distanceMeters,
          geofenceMatched: Boolean(activeConfig.enforceGeofence),
          wifiMatched: isWifiMatched,
          wifiVerificationMethod,
          wifiBssid: normalizedClientBssid,
        },
      });
    }

    // =========================================================================
    // CASE B: CHECK-IN (Absen Masuk)
    // =========================================================================
    const policy = shift.deductionPolicy;
    const shiftDurationMinutes = computeShiftDurationMinutes(
      shift.startTime,
      shift.endTime,
      Boolean(shift.isOvernight)
    );
    const empWithHourly = employee as typeof employee & {
      salaryType?: string | null;
      hourlyRate?: number | null;
    };
    const { grossDailySalary, effectiveHourlyRate } = resolveShiftGrossSalary({
      salaryType: empWithHourly.salaryType,
      dailySalary: employee.dailySalary,
      hourlyRate: empWithHourly.hourlyRate,
      shiftDurationMinutes,
    });

    const policyConfig = {
      mode: policy.mode,
      rate: policy.rate,
      hourlyRounding: policy.hourlyRounding,
      gracePeriodMinutes: policy.gracePeriodMinutes,
      maxDeductionPercent: policy.maxDeductionPercent,
      enableEarlyCheckOutDeduction: (policy as { enableEarlyCheckOutDeduction?: boolean }).enableEarlyCheckOutDeduction ?? true,
      employeeHourlyRate: effectiveHourlyRate,
      shiftDurationMinutes,
    };

    const latePreview = calculateLateDeduction(
      now,
      scheduledStart,
      grossDailySalary,
      policyConfig,
      shift.gracePeriodMinutes
    );

    const newRecord = await prisma.$transaction(async (tx) => {
      await assertPayrollPeriodUnlocked(tx, employeeOrgId, shiftDate);

      // Record scan log
      await tx.qRScanLog.create({
        data: {
          challengeId: qrValidation.challengeId!,
          userId: user.id,
          action: "CHECK_IN",
          scannedAt: now,
        },
      });

      // Create attendance record with telemetry & tenant isolation
      const record = await tx.attendanceRecord.create({
        data: {
          organizationId: employeeOrgId,
          branchId: (employee as { branchId?: string | null }).branchId ?? null,
          employeeId: employee.id,
          shiftId: shift.id,
          shiftDate,
          checkInTime: now,
          scheduledStartTime: scheduledStart,
          scheduledEndTime: scheduledEnd,
          status: "CHECKED_IN",
          lateMinutes: latePreview.lateMinutes,
          dailySalarySnapshot: grossDailySalary,
          deductionPolicySnapshot: JSON.stringify(policyConfig),
          lateDeduction: 0,
          netDailyEarnings: 0,
          checkInDeviceFingerprint: deviceFingerprint || null,
          checkInLatitude: latitude ?? null,
          checkInLongitude: longitude ?? null,
          checkInDistanceMeters: distanceMeters,
          checkInClientIp: clientIp,
          timezoneSource: parseRes.data.timezoneSource || "INTERNET",
          clientTimezone: parseRes.data.clientTimezone || null,
        },
      });

      // Transactional Audit Log with full telemetry
      await recordTransactionalAuditLog(tx, {
        actorId: user.id,
        actorRole: "EMPLOYEE",
        actorName: employee.fullName,
        action: "ATTENDANCE_RECORDED",
        targetEntity: "ATTENDANCE",
        targetId: record.id,
        newValues: {
          action: "CHECK_IN",
          employee: employee.fullName,
          shiftDate,
          checkInTime: now.toISOString(),
          isLate: latePreview.isLate,
          lateMinutes: latePreview.lateMinutes,
          expectedDeduction: latePreview.lateDeduction,
          clientIp,
          distanceMeters,
          gpsAccuracy: accuracy ?? null,
          wifiMatched: isWifiMatched,
          geofenceMatched: Boolean(activeConfig.enforceGeofence),
        },
        ipAddress: clientIp,
        userAgent,
        reason: "Employee punched check-in with dual geofence and WiFi verification",
      });

      return record;
    });

    return NextResponse.json({
      success: true,
      action: "CHECK_IN",
      status: "CHECKED_IN",
      message: latePreview.isLate
        ? `Absen masuk tercatat (terlambat ${
            latePreview.lateMinutes >= 60
              ? `${Math.floor(latePreview.lateMinutes / 60)}j ${latePreview.lateMinutes % 60 ? `${latePreview.lateMinutes % 60}m` : ""}`.trim()
              : `${latePreview.lateMinutes} menit`
          }).`
        : "Absen masuk berhasil dicatat.",
      attendance: {
        id: newRecord.id,
        shiftName: shift.name,
        shiftDate,
        scheduledCheckIn: formatJakartaDateTime(scheduledStart, orgTimeZone),
        actualCheckIn: formatJakartaDateTime(now, orgTimeZone),
        scheduledCheckOut: formatJakartaDateTime(scheduledEnd, orgTimeZone),
        isLate: latePreview.isLate,
        lateMinutes: latePreview.lateMinutes,
        status: "CHECKED_IN",
      },
      telemetry: {
        clientIp,
        distanceMeters,
        checkInClientIp: clientIp,
        checkInDistanceMeters: distanceMeters,
        geofenceMatched: Boolean(activeConfig.enforceGeofence),
        wifiMatched: isWifiMatched,
        wifiVerificationMethod,
        wifiBssid: normalizedClientBssid,
      },
    });
  } catch (error: any) {
    if (error?.message === "PAYROLL_PERIOD_FINALIZED") {
      return NextResponse.json(
        {
          error: "Periode penggajian untuk tanggal shift ini sudah difinalisasi dan terkunci.",
          code: "PAYROLL_PERIOD_FINALIZED",
        },
        { status: 409 }
      );
    }
    const p2002Target = JSON.stringify(error?.meta?.target || "");
    if (
      error?.message === "CONCURRENT_CHECKOUT" ||
      (error?.code === "P2002" &&
        (p2002Target.includes("shiftDate") || p2002Target.includes("employeeId")))
    ) {
      return NextResponse.json(
        {
          error: "Presensi untuk shift ini sudah tercatat. Permintaan ganda ditolak.",
          code: "CONCURRENT_ATTENDANCE_CONFLICT",
        },
        { status: 409 }
      );
    }
    console.error("Attendance scan handler error:", error);
    return NextResponse.json(
      { error: "Gagal memproses presensi. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
