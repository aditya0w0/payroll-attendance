import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Shield } from "lucide-react";
import type { DeductionPolicyItem, OrganizationInfo, ShiftItem } from "@/domain/models";
import { officeConfigService, organizationService, shiftPolicyService } from "@/services";
import { formatTenantDisplay } from "@/services/organizationService";
import { DomainError } from "@/core/errors";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { useToast } from "@/state/ToastContext";
import { formatIdr } from "@/i18n";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { ToggleSwitch } from "@/components/hig/ToggleSwitch";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import { MapLocationPicker } from "@/components/hig/MapLocationPicker";
import { QrCodeImage } from "@/components/hig/QrCodeImage";

function isUnconfiguredPin(lat: number, lng: number): boolean {
  return !Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001);
}

interface OnboardingWizardViewProps {
  onComplete: (tenantDisplayName?: string) => void;
}

export function OnboardingWizardView({ onComplete }: OnboardingWizardViewProps) {
  const { user } = useAuth();
  const { t, locale } = usePreferences();
  const { showToast } = useToast();
  const isId = locale === "id";

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [saving, setSaving] = useState(false);

  // Step 1: Tenant Name, Location & Wi-Fi state
  const [org, setOrg] = useState<OrganizationInfo | null>(null);
  const [tenantName, setTenantName] = useState("Kantor Utama");
  const [locationLabel, setLocationLabel] = useState("");
  const [latitude, setLatitude] = useState(-6.2088);
  const [longitude, setLongitude] = useState(106.8456);
  const [hasConfiguredPin, setHasConfiguredPin] = useState(false);
  const [radiusMeters, setRadiusMeters] = useState(50);
  const [autoSyncIp, setAutoSyncIp] = useState(true);
  const [detectedIp, setDetectedIp] = useState<string | null>(null);
  const [enforceGeofence, setEnforceGeofence] = useState(true);
  const [maxGpsAccuracy, setMaxGpsAccuracy] = useState(80);

  // Step 2: Late & Early-out rules state
  const [simLateMinutes, setSimLateMinutes] = useState(26);
  const [graceMinutes, setGraceMinutes] = useState(10);
  const [ratePerMinute, setRatePerMinute] = useState(500);
  const [earlyOutEnabled, setEarlyOutEnabled] = useState(true);
  const [defaultPolicy, setDefaultPolicy] = useState<DeductionPolicyItem | null>(null);
  const [defaultShift, setDefaultShift] = useState<ShiftItem | null>(null);

  // Step 3: Kiosk <-> Mobile interactive preview state
  const [previewMode, setPreviewMode] = useState<"ontime" | "late">("ontime");
  const [qrCountdown, setQrCountdown] = useState(5);
  const [demoQrSeed, setDemoQrSeed] = useState(() => Date.now());

  // Hydrate initial defaults from the Owner's workspace
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [orgInfo, officeCfg, policies, shifts] = await Promise.all([
          organizationService.get().catch(() => null),
          officeConfigService.get().catch(() => null),
          shiftPolicyService.listPolicies().catch(() => []),
          shiftPolicyService.listShifts().catch(() => []),
        ]);
        if (!active) return;
        if (orgInfo) {
          setOrg(orgInfo);
          setTenantName(orgInfo.name || "Kantor Utama");
          setLocationLabel(orgInfo.locationLabel || "");
        }
        if (officeCfg) {
          if (!orgInfo?.name) setTenantName(officeCfg.officeName || "Kantor Utama");
          if (!isUnconfiguredPin(officeCfg.latitude, officeCfg.longitude)) {
            setLatitude(officeCfg.latitude);
            setLongitude(officeCfg.longitude);
            setHasConfiguredPin(true);
          } else {
            setHasConfiguredPin(false);
          }
          setRadiusMeters(officeCfg.radiusMeters || 50);
          setAutoSyncIp(officeCfg.autoSyncIp ?? true);
          setDetectedIp(officeCfg.officePublicIp ?? null);
          setEnforceGeofence(officeCfg.enforceGeofence ?? true);
          setMaxGpsAccuracy(officeCfg.maxGpsAccuracy || 80);
        }
        if (policies[0]) {
          setDefaultPolicy(policies[0]);
          setGraceMinutes(policies[0].gracePeriodMinutes);
          setRatePerMinute(
            policies[0].mode === "PER_HOUR"
              ? Math.max(1, Math.round(policies[0].rate / 60))
              : Math.max(1, policies[0].rate)
          );
          setEarlyOutEnabled(policies[0].enableEarlyCheckOutDeduction ?? true);
        }
        if (shifts[0]) {
          setDefaultShift(shifts[0]);
        }
      } catch {
        // Keep clean defaults if initial load fails
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Rotate live demo QR on Step 3
  useEffect(() => {
    if (step !== 3) return;
    setDemoQrSeed(Date.now());
    const timer = setInterval(() => {
      setQrCountdown((prev) => {
        if (prev <= 1) {
          setDemoQrSeed(Date.now());
          return 5;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const billedLateMinutes = Math.max(0, simLateMinutes - graceMinutes);
  const simulatedDeduction = billedLateMinutes * ratePerMinute;
  const graceBarPct = Math.min(100, (Math.min(simLateMinutes, graceMinutes) / 60) * 100);
  const lateBarPct = Math.min(100 - graceBarPct, (billedLateMinutes / 60) * 100);

  // Step 3 dynamic preview math using the Owner's real Step 2 settings
  const demoDailySalary = 150000;
  const demoLateBilled = Math.max(0, 14 - graceMinutes);
  const demoLateCut = demoLateBilled * ratePerMinute;
  const demoTodayNet = previewMode === "ontime" ? demoDailySalary : Math.max(0, demoDailySalary - demoLateCut);
  const demoMonthAcc = previewMode === "ontime" ? 2850000 : 2850000 - demoLateCut;

  const displayTenantName = formatTenantDisplay(
    tenantName || "Kantor Utama",
    locationLabel
  );

  const handleNext = async () => {
    if (step === 1) {
      setSaving(true);
      try {
        let publicIp = detectedIp;
        if (autoSyncIp && !publicIp) {
          publicIp = await officeConfigService.detectMyIp().catch(() => null);
          if (publicIp) setDetectedIp(publicIp);
        }
        const cleanName = tenantName.trim() || "Kantor Utama";
        const cleanLoc = locationLabel.trim() || null;
        const formattedDisplay = formatTenantDisplay(cleanName, cleanLoc);
        const [updatedOrg] = await Promise.all([
          organizationService.update({ name: cleanName, locationLabel: cleanLoc }),
          officeConfigService.save({
            officeName: formattedDisplay,
            latitude: hasConfiguredPin ? latitude : 0,
            longitude: hasConfiguredPin ? longitude : 0,
            radiusMeters,
            officePublicIp: publicIp,
            autoSyncIp,
            // Only enforce Wi-Fi IP lock when a public IP was actually detected
            enforceWifiIp: Boolean(autoSyncIp && publicIp),
            enforceGeofence,
            maxGpsAccuracy,
          }),
        ]);
        if (updatedOrg) setOrg(updatedOrg);
        if (!hasConfiguredPin && enforceGeofence) {
          showToast(
            isId
              ? "Lokasi kantor belum ditentukan — atur pin di Pengaturan Kantor agar karyawan dapat presensi."
              : "Office pin not set yet — set it in Office Settings before employees punch in.",
            "info"
          );
        }
        setStep(2);
      } catch (err) {
        showToast(DomainError.fromUnknown(err).message, "error");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (step === 2) {
      setSaving(true);
      try {
        const safeRatePerMinute = Math.max(1, Math.round(ratePerMinute || 500));
        if (defaultPolicy) {
          const preservedMode =
            defaultPolicy.mode === "PER_HOUR"
              ? "PER_HOUR"
              : defaultPolicy.mode === "PROPORTIONAL_HOURLY"
                ? "PROPORTIONAL_HOURLY"
                : "PER_MINUTE";
          const nextRate =
            preservedMode === "PER_HOUR"
              ? safeRatePerMinute * 60
              : preservedMode === "PROPORTIONAL_HOURLY"
                ? defaultPolicy.rate
                : safeRatePerMinute;
          await shiftPolicyService.updatePolicy({
            id: defaultPolicy.id,
            name: defaultPolicy.name,
            mode: preservedMode,
            rate: nextRate,
            hourlyRounding: defaultPolicy.hourlyRounding,
            gracePeriodMinutes: graceMinutes,
            maxDeductionPercent: defaultPolicy.maxDeductionPercent,
            enableEarlyCheckOutDeduction: earlyOutEnabled,
          });
        }
        if (defaultShift) {
          await shiftPolicyService.updateShift({
            id: defaultShift.id,
            name: defaultShift.name,
            startTime: defaultShift.startTime,
            endTime: defaultShift.endTime,
            isOvernight: defaultShift.isOvernight,
            gracePeriodMinutes: graceMinutes,
            earlyCheckInMinutes: defaultShift.earlyCheckInMinutes ?? 60,
            applicableDays: defaultShift.applicableDays,
            deductionPolicyId: defaultShift.deductionPolicyId,
          });
        }
        setStep(3);
      } catch (err) {
        showToast(DomainError.fromUnknown(err).message, "error");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (step === 3) {
      setStep(4);
      return;
    }

    onComplete(displayTenantName);
  };

  const stepperTabs: Array<{ num: 1 | 2 | 3 | 4; label: string }> = [
    { num: 1, label: t.onboarding.step1Tab },
    { num: 2, label: t.onboarding.step2Tab },
    { num: 3, label: t.onboarding.step3Tab },
    { num: 4, label: t.onboarding.step4Tab },
  ];

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-ink flex flex-col select-none">
      {/* Top macOS Stepper Bar */}
      <header
        data-tauri-drag-region
        className="h-14 px-6 border-b border-separator bg-surface flex items-center justify-between shrink-0"
      >
        <div className="w-20 shrink-0" />

        <div className="flex items-center gap-5 overflow-x-auto">
          {stepperTabs.map((item) => {
            const done = step > item.num;
            const active = step === item.num;
            return (
              <button
                key={item.num}
                type="button"
                disabled={item.num > step}
                aria-current={active ? "step" : undefined}
                onClick={() => {
                  if (item.num <= step) setStep(item.num);
                }}
                className="flex items-center gap-2 whitespace-nowrap text-[12px] disabled:opacity-60"
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold tabular-nums ${
                    done
                      ? "bg-success-solid text-white"
                      : active
                      ? "bg-accent-solid text-white"
                      : "bg-pill text-muted"
                  }`}
                >
                  {done ? <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" /> : item.num}
                </span>
                <span
                  className={
                    active
                      ? "font-semibold text-ink"
                      : "font-medium text-muted"
                  }
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="w-20 flex justify-end shrink-0">
          <button
            type="button"
            onClick={() => onComplete(displayTenantName)}
            className="text-[12px] font-medium text-muted hover:text-ink"
          >
            {t.onboarding.skip}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-[680px] mx-auto space-y-6">
          {/* STEP 1: LOCATION & WI-FI */}
          {step === 1 && (
            <>
              <div className="text-center space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-accent-tint text-accent">
                  {t.onboarding.stepOf.replace("{step}", "1")}
                </span>
                <h1 className="text-[26px] font-bold tracking-tight">{t.onboarding.step1Title}</h1>
                <p className="text-[13px] text-muted">
                  {t.onboarding.step1Desc}
                </p>
              </div>

              <Card className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="onboard-tenant-name" className="hig-label">
                      {isId ? "Nama Bisnis / Tenant" : "Business / Tenant Name"}
                    </label>
                    <input
                      id="onboard-tenant-name"
                      className="hig-input"
                      value={tenantName}
                      onChange={(e) => setTenantName(e.target.value)}
                      placeholder={isId ? "Nama bisnis Anda" : "Your business name"}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="onboard-location-label" className="hig-label">
                      {isId ? "Lokasi / Cabang" : "Branch / Location"}
                    </label>
                    <input
                      id="onboard-location-label"
                      className="hig-input"
                      value={locationLabel}
                      onChange={(e) => setLocationLabel(e.target.value)}
                      placeholder={isId ? "Nama cabang atau area" : "Branch or area"}
                    />
                  </div>
                  <div>
                    <label htmlFor="onboard-radius" className="hig-label">
                      {t.onboarding.step1RadiusLabel}
                    </label>
                    <select
                      id="onboard-radius"
                      className="hig-input tabular-nums"
                      value={radiusMeters}
                      onChange={(e) => setRadiusMeters(Number(e.target.value))}
                    >
                      <option value={25}>25m</option>
                      <option value={50}>50m</option>
                      <option value={100}>100m</option>
                      <option value={200}>200m</option>
                    </select>
                  </div>
                </div>

                {!hasConfiguredPin && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] border bg-warning-tint border-[var(--hig-orange)]/25 text-warning"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="leading-snug">
                      {isId
                        ? "Tentukan titik lokasi kantor Anda di peta agar presensi Geofence GPS aktif."
                        : "Set your office pin on the map so GPS Geofence attendance can verify employee check-ins."}
                    </span>
                  </div>
                )}

                <MapLocationPicker
                  latitude={latitude}
                  longitude={longitude}
                  radiusMeters={radiusMeters}
                  officeName={displayTenantName}
                  radiusBadgePrefix={isId ? "Radius:" : "Radius:"}
                  radiusBadgeValue={`${radiusMeters}m`}
                  onChange={({ latitude: lat, longitude: lng }) => {
                    setLatitude(lat);
                    setLongitude(lng);
                    setHasConfiguredPin(!isUnconfiguredPin(lat, lng));
                  }}
                />
              </Card>

              <Card className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold">
                      {t.onboarding.step1AutoSyncTitle}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success-tint text-success">
                      {t.onboarding.step1Recommended}
                    </span>
                  </div>
                  <p className="text-[12px] text-muted leading-relaxed">
                    {t.onboarding.step1AutoSyncDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={autoSyncIp}
                  onChange={setAutoSyncIp}
                  label={t.onboarding.step1AutoSyncTitle}
                />
              </Card>
            </>
          )}

          {/* STEP 2: LATE & EARLY-OUT RULES */}
          {step === 2 && (
            <>
              <div className="text-center space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-accent-tint text-accent">
                  {t.onboarding.stepOf.replace("{step}", "2")}
                </span>
                <h1 className="text-[26px] font-bold tracking-tight">{t.onboarding.step2Title}</h1>
                <p className="text-[13px] text-muted">
                  {t.onboarding.step2Desc}
                </p>
              </div>

              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold">{t.onboarding.step2SimTitle}</span>
                  <span className="text-[16px] font-bold text-warning tabular-nums">
                    {simLateMinutes} {t.onboarding.step2MinutesUnit}
                  </span>
                </div>

                <div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    value={simLateMinutes}
                    onChange={(e) => setSimLateMinutes(Number(e.target.value))}
                    className="w-full accent-accent cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] text-subtle tabular-nums mt-1">
                    <span>{t.onboarding.step2OnTimeLabel}</span>
                    <span>
                      {t.onboarding.step2GraceLabel} {graceMinutes}m
                    </span>
                    <span>30m</span>
                    <span>60m</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="hig-label">
                      {t.onboarding.step2GraceLabel} ({t.onboarding.step2MinutesUnit})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      className="hig-input tabular-nums"
                      value={graceMinutes}
                      onChange={(e) => setGraceMinutes(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                  <div>
                    <label className="hig-label">
                      {t.onboarding.step2RateLabel}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      className="hig-input tabular-nums"
                      value={ratePerMinute}
                      onChange={(e) => setRatePerMinute(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                </div>

                {/* Live Calculation Inset Box */}
                <div className="p-4 rounded-xl bg-surface-alt border border-separator space-y-2.5">
                  <div className="text-[11px] text-muted tabular-nums">
                    {t.onboarding.step2FormulaHeader} ({formatIdr(ratePerMinute)} /{" "}
                    {t.onboarding.step2MinutesUnit}):
                  </div>
                  <div className="text-[14px] font-semibold tabular-nums flex flex-wrap items-center gap-1.5">
                    {billedLateMinutes > 0 ? (
                      <>
                        <span>
                          {t.onboarding.step2LatePrefix} <strong>{simLateMinutes}m</strong>
                        </span>
                        <span className="text-subtle">→</span>
                        <span>
                          {t.onboarding.step2GraceLabel} {graceMinutes}m
                        </span>
                        <span className="text-subtle">→</span>
                        <span>
                          {t.onboarding.step2DeductionPrefix} {billedLateMinutes}m ={" "}
                          <span className="text-danger font-bold">
                            {formatIdr(simulatedDeduction)}
                          </span>
                        </span>
                      </>
                    ) : (
                      <span className="text-success">{t.onboarding.step2NoDeduction}</span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-pill overflow-hidden flex">
                    <div
                      style={{ width: `${graceBarPct}%` }}
                      className="h-full bg-success"
                    />
                    <div
                      style={{ width: `${lateBarPct}%` }}
                      className="h-full bg-danger"
                    />
                  </div>
                </div>
              </Card>

              <Card className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-[14px] font-semibold">{t.onboarding.step2EarlyTitle}</div>
                  <p className="text-[12px] text-muted leading-relaxed">
                    {t.onboarding.step2EarlyDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={earlyOutEnabled}
                  onChange={setEarlyOutEnabled}
                  label={t.onboarding.step2EarlyTitle}
                />
              </Card>
            </>
          )}

          {/* STEP 3: KIOSK QR <-> MOBILE EMPLOYEE PREVIEW */}
          {step === 3 && (
            <>
              <div className="text-center space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-accent-tint text-accent">
                  {t.onboarding.stepOf.replace("{step}", "3")}
                </span>
                <h1 className="text-[26px] font-bold tracking-tight">{t.onboarding.step3Title}</h1>
                <p className="text-[13px] text-muted max-w-lg mx-auto">
                  {t.onboarding.step3Desc}
                </p>
              </div>

              <div className="flex justify-center">
                <SegmentedControl
                  value={previewMode}
                  onChange={setPreviewMode}
                  options={[
                    { value: "ontime", label: t.onboarding.step3TabOnTime },
                    { value: "late", label: t.onboarding.step3TabLate },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-5 pt-2">
                {/* Kiosk Display Card */}
                <Card padding="lg" className="text-center space-y-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-subtle">
                    {t.onboarding.step3KioskLabel}
                  </div>
                  <div className="relative inline-flex p-3 rounded-2xl bg-white border border-line shadow-sm">
                    <QrCodeImage
                      value={`AIRAPAY-DEMO-${demoQrSeed}`}
                      alt="Demo Dynamic QR"
                      className="w-[156px] h-[156px] rounded-md"
                      margin={1}
                      errorCorrectionLevel="H"
                    />
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="w-8 h-8 rounded-lg bg-accent text-white flex items-center justify-center shadow-sm">
                        <Shield className="w-4 h-4 stroke-[2.2]" />
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] font-semibold text-accent tabular-nums">
                    {t.onboarding.step3TokenRotate} · {qrCountdown}s
                  </div>
                </Card>

                {/* Center Scan Indicator */}
                <div className="flex flex-col items-center justify-center gap-1 text-subtle">
                  <div className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-accent opacity-40" />
                    <span className="w-2 h-2 rounded-full bg-accent" />
                  </div>
                  <span className="text-[10px] font-semibold tracking-wider uppercase">SCAN</span>
                </div>

                {/* Stylized iPhone Frame */}
                <div className="rounded-[28px] border-[6px] border-[#1d1d1f] dark:border-[#38383a] bg-surface p-4 shadow-lg space-y-3.5">
                  <div className="w-16 h-3.5 rounded-full bg-[#1d1d1f] dark:bg-[#38383a] mx-auto" />

                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                        previewMode === "ontime"
                          ? "bg-success-tint text-success"
                          : "bg-warning-tint text-warning"
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </div>
                    <div>
                      <div className="text-[12px] font-semibold tabular-nums">
                        {t.onboarding.step3PhoneTitle}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          previewMode === "ontime"
                            ? "text-success"
                            : "text-warning"
                        }`}
                      >
                        {previewMode === "ontime"
                          ? t.onboarding.step3PhoneOnTime
                          : t.onboarding.step3PhoneLate}
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-surface-alt border border-separator space-y-2.5">
                    <div>
                      <div className="text-[10px] text-muted">
                        {t.onboarding.step3TodayPay}
                      </div>
                      <div className="text-[20px] font-bold tabular-nums text-success">
                        +{formatIdr(demoTodayNet)}
                      </div>
                    </div>

                    {previewMode === "late" && demoLateCut > 0 && (
                      <div className="flex items-center justify-between text-[11px] tabular-nums text-danger">
                        <span>
                          {t.onboarding.step3LateCut} ({demoLateBilled}m)
                        </span>
                        <span className="font-semibold">-{formatIdr(demoLateCut)}</span>
                      </div>
                    )}

                    <div className="pt-2 border-t border-separator flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-muted">
                        {t.onboarding.step3MonthAcc}
                      </span>
                      <span className="font-semibold">{formatIdr(demoMonthAcc)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* STEP 4: READY TO USE */}
          {step === 4 && (
            <>
              <div className="text-center space-y-3 pt-2">
                <div className="w-14 h-14 rounded-full bg-success-tint text-success flex items-center justify-center mx-auto">
                  <Check className="w-7 h-7 stroke-[2.5]" />
                </div>
                <h1 className="text-[28px] font-bold tracking-tight">{t.onboarding.step4Title}</h1>
                <p className="text-[13px] text-muted">
                  {t.onboarding.step4Desc.replace("{office}", displayTenantName)}
                </p>
              </div>

              <Card padding="none" className="divide-y divide-separator">
                <SummaryRow
                  title={t.onboarding.step4Item1Title}
                  subtitle={`${displayTenantName}${org?.joinCode ? ` · ${org.joinCode}` : ""} · ${user?.email ?? ""}`}
                />
                <SummaryRow
                  title={t.onboarding.step4Item2Title}
                  subtitle={`${
                    hasConfiguredPin
                      ? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
                      : isId
                      ? "Pin belum diatur (atur di Pengaturan Kantor)"
                      : "Pin not set (configure in Office Settings)"
                  } · ${t.onboarding.step1RadiusLabel} ${radiusMeters}m · ${
                    autoSyncIp ? t.onboarding.autoSyncOn : t.onboarding.autoSyncOff
                  }`}
                />
                <SummaryRow
                  title={t.onboarding.step4Item3Title}
                  subtitle={`${t.onboarding.step2GraceLabel} ${graceMinutes}m · ${formatIdr(ratePerMinute)}/mnt · ${
                    earlyOutEnabled ? t.onboarding.earlyOn : t.onboarding.earlyOff
                  }`}
                />
                <SummaryRow
                  title={t.onboarding.step4Item4Title}
                  subtitle={t.onboarding.step4Item4Desc}
                />
              </Card>
            </>
          )}
        </div>
      </main>

      {/* Bottom macOS Footer */}
      <footer className="h-16 px-6 border-t border-separator bg-surface flex items-center justify-between shrink-0">
        <div>
          {step > 1 ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : 1))}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.onboarding.previous}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => onComplete(displayTenantName)}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.onboarding.back}</span>
            </Button>
          )}
        </div>

        {/* Apple HIG Progress Dots */}
        <div className="flex items-center gap-1.5">
          {([1, 2, 3, 4] as const).map((n) => (
            <span
              key={n}
              className={`h-1.5 rounded-full transition-all ${
                step === n ? "w-6 bg-accent" : "w-1.5 bg-[var(--hig-border)]"
              }`}
            />
          ))}
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          loading={saving}
          onClick={() => void handleNext()}
        >
          <span>{step === 4 ? t.onboarding.openConsole : t.onboarding.next}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Button>
      </footer>
    </div>
  );
}

function SummaryRow({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="px-5 py-4 flex items-center gap-3.5">
      <div className="w-6 h-6 rounded-full bg-success text-white flex items-center justify-center shrink-0">
        <Check className="w-3.5 h-3.5 stroke-[3]" />
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold">{title}</div>
        <div className="text-[12px] text-muted truncate tabular-nums mt-0.5">
          {subtitle}
        </div>
      </div>
    </div>
  );
}
