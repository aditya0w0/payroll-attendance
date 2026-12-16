import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Lock,
  MapPin,
  QrCode,
  Shield,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/state/AuthContext";
import { usePreferences } from "@/state/PreferencesContext";
import { isMacOS } from "@/core/platform";
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { ErrorBanner } from "@/components/hig/EmptyState";
import { SegmentedControl } from "@/components/hig/SegmentedControl";
import introHeroKioskImg from "@/assets/intro/intro-hero-kiosk.jpg";
import introPresenceTrustImg from "@/assets/intro/intro-presence-trust.jpg";
import introPayrollClarityImg from "@/assets/intro/intro-payroll-clarity.jpg";

const WELCOME_SEEN_KEY = "airapay_welcome_seen";

// Apple fluid spring & deceleration curves (single-play choreographed motion, zero endless loops)
const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const STEP_PILL_SPRING = { type: "spring" as const, stiffness: 420, damping: 32, mass: 0.85 };

const slideVariants = {
  enter: (direction: number) => ({
    x: direction >= 0 ? 32 : -32,
    opacity: 0,
    scale: 0.988,
  }),
  center: {
    x: 0,
    opacity: 1,
    scale: 1,
    transition: {
      duration: 0.42,
      ease: APPLE_EASE,
    },
  },
  exit: (direction: number) => ({
    x: direction >= 0 ? -24 : 24,
    opacity: 0,
    scale: 0.992,
    transition: {
      duration: 0.2,
      ease: [0.4, 0, 1, 1] as [number, number, number, number],
    },
  }),
};

function revealItem(delay = 0) {
  return {
    initial: { opacity: 0, y: 12 },
    animate: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.44, delay, ease: APPLE_EASE },
    },
  };
}

function revealMedia(delay = 0.04) {
  return {
    initial: { opacity: 0, scale: 0.965, y: 8 },
    animate: {
      opacity: 1,
      scale: 1,
      y: 0,
      transition: { duration: 0.52, delay, ease: APPLE_EASE },
    },
  };
}

function GoogleGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.38-2.29V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.86 8.88 4.75 12 4.75z"
      />
    </svg>
  );
}

export function LoginView() {
  const {
    busy,
    error,
    pendingActivation,
    clearError,
    loginWithGoogle,
    activateWithCode,
    cancelActivation,
  } = useAuth();
  const { t, locale, setLocale } = usePreferences();
  const isId = locale === "id";
  const [activationCode, setActivationCode] = useState("");

  // Show the Apple Setup Assistant intro on first launch; returning owners jump straight to Sign In
  const [[step, direction], setSlideState] = useState<[number, number]>(() => {
    try {
      return localStorage.getItem(WELCOME_SEEN_KEY) === "true" ? [3, 1] : [0, 1];
    } catch {
      return [0, 1];
    }
  });

  // Warm secondary intro visuals in background so slide transitions never flash or stall
  useEffect(() => {
    const preload = [introHeroKioskImg, introPresenceTrustImg, introPayrollClarityImg];
    preload.forEach((src) => {
      const img = new Image();
      img.decoding = "async";
      img.src = src;
    });
  }, []);

  const markWelcomeSeen = useCallback(() => {
    try {
      localStorage.setItem(WELCOME_SEEN_KEY, "true");
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const goToStep = useCallback(
    (nextStep: number) => {
      const clamped = Math.max(0, Math.min(3, nextStep));
      setSlideState(([prev]) => {
        if (prev === clamped) return [prev, 0];
        if (clamped === 3) markWelcomeSeen();
        return [clamped, clamped > prev ? 1 : -1];
      });
    },
    [markWelcomeSeen]
  );

  // Keyboard arrow navigation across the intro flow (ignored while typing inside an input)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowRight" && step < 3) {
        e.preventDefault();
        goToStep(step + 1);
      } else if (e.key === "ArrowLeft" && step > 0) {
        e.preventDefault();
        goToStep(step - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [step, goToStep]);

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCode.trim()) return;
    await activateWithCode(activationCode.trim());
  };

  const handleGoogleSignIn = async () => {
    markWelcomeSeen();
    await loginWithGoogle();
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="h-screen w-screen overflow-hidden bg-canvas flex flex-col select-none">
        {/* macOS Top Bar */}
        <header
          data-tauri-drag-region
          className="h-14 px-6 border-b border-separator bg-surface flex items-center justify-between shrink-0"
        >
          <div className={`${isMacOS ? "pl-16" : ""} flex items-center gap-2`}>
            <div className="w-6 h-6 rounded-md bg-accent-solid text-white flex items-center justify-center">
              <Shield className="w-3.5 h-3.5 stroke-[2.2]" aria-hidden="true" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight">{t.app.name}</span>
          </div>

          <div className="flex items-center gap-3">
            <SegmentedControl
              size="sm"
              value={locale}
              onChange={setLocale}
              options={[
                { value: "en", label: "EN" },
                { value: "id", label: "ID" },
              ]}
            />
            {step < 3 ? (
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="text-[12px] font-medium text-muted hover:text-ink px-2 py-1 rounded-md transition-colors"
              >
                {t.welcome.skip}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToStep(0)}
                className="text-[12px] font-medium text-muted hover:text-ink px-2 py-1 rounded-md transition-colors"
              >
                {t.welcome.replayIntro}
              </button>
            )}
          </div>
        </header>

        {/* Main Animated Slide Canvas */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden flex items-center justify-center p-6 sm:p-8">
          <div className="w-full max-w-[780px]">
            <AnimatePresence mode="wait" custom={direction} initial={false}>
              {step === 0 && (
                <motion.section
                  key="intro-step-0"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  aria-label={t.welcome.slide1Title}
                  className="space-y-6"
                >
                  {/* Hero Apple Hardware Centerpiece */}
                  <motion.div
                    {...revealMedia(0.03)}
                    className="relative overflow-hidden rounded-2xl border border-separator bg-[#F5F5F7] dark:bg-[#1C1C1E] shadow-sm"
                  >
                    <img
                      src={introHeroKioskImg}
                      alt={
                        isId
                          ? "Bingkai pemindai aluminium dan kaca optik terverifikasi AiraPay"
                          : "AiraPay anodized aluminum and optical glass verification frame"
                      }
                      width={1344}
                      height={756}
                      fetchPriority="high"
                      decoding="async"
                      className="w-full h-[220px] sm:h-[260px] object-cover object-center block dark:brightness-[0.93] dark:contrast-[1.03]"
                    />
                  </motion.div>

                  {/* Editorial Headline & Calm Capability Strip */}
                  <div className="text-center max-w-[560px] mx-auto space-y-2.5">
                    <motion.h1
                      {...revealItem(0.08)}
                      className="text-[26px] sm:text-[30px] font-bold tracking-[-0.025em] text-ink leading-[1.15]"
                    >
                      {t.welcome.slide1Title}
                    </motion.h1>
                    <motion.p
                      {...revealItem(0.14)}
                      className="text-[14px] text-muted leading-relaxed"
                    >
                      {t.welcome.slide1Desc}
                    </motion.p>
                  </div>

                  {/* Restrained Hairline Metadata Strip (avoids 3 copy-paste icon cards) */}
                  <motion.div
                    {...revealItem(0.2)}
                    className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-separator rounded-xl border border-separator bg-surface"
                  >
                    <div className="px-4 py-3 flex items-center justify-center gap-2.5">
                      <QrCode className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                      <span className="text-[12.5px] font-semibold text-ink">
                        {t.welcome.slide1Pill1}
                      </span>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-center gap-2.5">
                      <MapPin className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
                      <span className="text-[12.5px] font-semibold text-ink">
                        {t.welcome.slide1Pill2}
                      </span>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-center gap-2.5">
                      <Wallet className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />
                      <span className="text-[12.5px] font-semibold text-ink">
                        {t.welcome.slide1Pill3}
                      </span>
                    </div>
                  </motion.div>
                </motion.section>
              )}

              {step === 1 && (
                <motion.section
                  key="intro-step-1"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  aria-label={t.welcome.slide2Title}
                  className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center"
                >
                  {/* Left: Hardware Presence Visual (4:3) */}
                  <motion.div
                    {...revealMedia(0.04)}
                    className="md:col-span-5 overflow-hidden rounded-2xl border border-separator bg-[#F5F5F7] dark:bg-[#1C1C1E] shadow-sm"
                  >
                    <img
                      src={introPresenceTrustImg}
                      alt={
                        isId
                          ? "Cincin geofence dan sinyal kedekatan kantor AiraPay"
                          : "AiraPay precision geofence ring and verified store proximity hardware"
                      }
                      width={1152}
                      height={864}
                      decoding="async"
                      className="w-full aspect-[4/3] object-cover object-center block dark:brightness-[0.93] dark:contrast-[1.03]"
                    />
                  </motion.div>

                  {/* Right: Verification Layers */}
                  <div className="md:col-span-7 space-y-4">
                    <div className="space-y-1.5">
                      <motion.h1
                        {...revealItem(0.07)}
                        className="text-[24px] sm:text-[26px] font-bold tracking-[-0.025em] text-ink leading-tight"
                      >
                        {t.welcome.slide2Title}
                      </motion.h1>
                      <motion.p
                        {...revealItem(0.12)}
                        className="text-[13.5px] text-muted leading-relaxed"
                      >
                        {t.welcome.slide2Desc}
                      </motion.p>
                    </div>

                    <Card padding="none" className="divide-y divide-separator">
                      <motion.div {...revealItem(0.16)} className="p-3.5 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-accent-tint text-accent flex items-center justify-center shrink-0 mt-0.5">
                          <Smartphone className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink">
                            {t.welcome.slide2Item1Title}
                          </div>
                          <div className="text-[12px] text-muted mt-0.5 leading-relaxed">
                            {t.welcome.slide2Item1Desc}
                          </div>
                        </div>
                      </motion.div>
                      <motion.div {...revealItem(0.21)} className="p-3.5 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-success-tint text-success flex items-center justify-center shrink-0 mt-0.5">
                          <QrCode className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink">
                            {t.welcome.slide2Item2Title}
                          </div>
                          <div className="text-[12px] text-muted mt-0.5 leading-relaxed">
                            {t.welcome.slide2Item2Desc}
                          </div>
                        </div>
                      </motion.div>
                      <motion.div {...revealItem(0.26)} className="p-3.5 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-warning-tint text-warning flex items-center justify-center shrink-0 mt-0.5">
                          <MapPin className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink">
                            {t.welcome.slide2Item3Title}
                          </div>
                          <div className="text-[12px] text-muted mt-0.5 leading-relaxed">
                            {t.welcome.slide2Item3Desc}
                          </div>
                        </div>
                      </motion.div>
                    </Card>
                  </div>
                </motion.section>
              )}

              {step === 2 && (
                <motion.section
                  key="intro-step-2"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  aria-label={t.welcome.slide3Title}
                  className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center"
                >
                  {/* Left: Payroll Breakdown & Ed25519 Audit Proof */}
                  <div className="md:col-span-7 space-y-4 order-2 md:order-1">
                    <div className="space-y-1.5">
                      <motion.h1
                        {...revealItem(0.07)}
                        className="text-[24px] sm:text-[26px] font-bold tracking-[-0.025em] text-ink leading-tight"
                      >
                        {t.welcome.slide3Title}
                      </motion.h1>
                      <motion.p
                        {...revealItem(0.12)}
                        className="text-[13.5px] text-muted leading-relaxed"
                      >
                        {t.welcome.slide3Desc}
                      </motion.p>
                    </div>

                    <motion.div {...revealItem(0.18)}>
                      <Card padding="md" className="space-y-3.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-subtle">
                          {isId ? "Contoh Perhitungan Harian" : "Sample Daily Calculation"}
                        </div>
                        <div className="grid grid-cols-3 gap-2.5 text-center">
                          <div className="p-3 rounded-xl bg-surface-alt border border-separator">
                            <div className="text-[11px] text-muted">{t.welcome.slide3Daily}</div>
                            <div className="text-[15px] font-bold tabular-nums text-ink mt-1">
                              Rp150.000
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-surface-alt border border-separator">
                            <div className="text-[11px] text-muted">
                              {t.welcome.slide3Deduction}
                            </div>
                            <div className="text-[15px] font-bold tabular-nums text-danger mt-1">
                              -Rp2.000
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-success-tint border border-[var(--hig-green)]/25">
                            <div className="text-[11px] text-success font-medium">
                              {t.welcome.slide3Net}
                            </div>
                            <div className="text-[15px] font-bold tabular-nums text-success mt-1">
                              Rp148.000
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-surface-alt border border-separator text-[12px] text-muted">
                          <ShieldCheck className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
                          <span>{t.welcome.slide3AuditNote}</span>
                        </div>
                      </Card>
                    </motion.div>
                  </div>

                  {/* Right: Stacked Ledger Cards Visual (4:3) */}
                  <motion.div
                    {...revealMedia(0.05)}
                    className="md:col-span-5 order-1 md:order-2 overflow-hidden rounded-2xl border border-separator bg-[#F5F5F7] dark:bg-[#1C1C1E] shadow-sm"
                  >
                    <img
                      src={introPayrollClarityImg}
                      alt={
                        isId
                          ? "Kartu buku besar gaji berlapis terverifikasi AiraPay"
                          : "AiraPay layered payroll ledger cards with metallic verification seal"
                      }
                      width={1152}
                      height={864}
                      decoding="async"
                      className="w-full aspect-[4/3] object-cover object-center block dark:brightness-[0.93] dark:contrast-[1.03]"
                    />
                  </motion.div>
                </motion.section>
              )}

              {step === 3 && (
                <motion.section
                  key={pendingActivation ? "intro-step-3-activate" : "intro-step-3-signin"}
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  aria-label={pendingActivation ? "Activate Workspace" : t.welcome.slide4Title}
                  className="max-w-[420px] mx-auto space-y-5"
                >
                  {pendingActivation ? (
                    <>
                      <div className="text-center space-y-2.5">
                        <motion.div
                          {...revealMedia(0.02)}
                          className="w-14 h-14 rounded-2xl bg-accent-solid text-white flex items-center justify-center mx-auto shadow-sm"
                        >
                          <KeyRound className="w-6 h-6 stroke-[2]" aria-hidden="true" />
                        </motion.div>
                        <motion.h1
                          {...revealItem(0.07)}
                          className="text-[24px] font-bold tracking-[-0.02em] text-ink"
                        >
                          {isId ? "Masukkan Kode Aktivasi" : "Enter Activation Code"}
                        </motion.h1>
                        <motion.p
                          {...revealItem(0.12)}
                          className="text-[13px] text-muted leading-relaxed"
                        >
                          {isId
                            ? "Akun Google Anda terverifikasi. Masukkan kode lisensi dari tim AiraPay untuk mengaktifkan workspace bisnis Anda."
                            : "Your Google account is verified. Enter the license code provided by AiraPay to activate your business workspace."}
                        </motion.p>
                      </div>

                      {error && (
                        <ErrorBanner message={error} onRetry={clearError} retryLabel={t.app.close} />
                      )}

                      <motion.div {...revealItem(0.16)}>
                        <Card padding="lg" className="space-y-4">
                          {/* Verified Google Account Pill */}
                          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-surface-alt border border-separator">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {pendingActivation.picture ? (
                                <img
                                  src={pendingActivation.picture}
                                  alt={pendingActivation.name || pendingActivation.email}
                                  width={32}
                                  height={32}
                                  referrerPolicy="no-referrer"
                                  className="w-8 h-8 rounded-full object-cover border border-line shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-accent-tint text-accent flex items-center justify-center text-[12px] font-bold shrink-0">
                                  {(pendingActivation.name || pendingActivation.email)
                                    .slice(0, 1)
                                    .toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-[12.5px] font-semibold truncate">
                                  {pendingActivation.name || pendingActivation.email}
                                </div>
                                <div className="text-[11px] text-muted truncate">
                                  {pendingActivation.email}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setActivationCode("");
                                cancelActivation();
                              }}
                              className="text-[11.5px] font-medium text-accent hover:underline whitespace-nowrap shrink-0"
                            >
                              {isId ? "Ganti Akun" : "Switch"}
                            </button>
                          </div>

                          <form onSubmit={handleActivateSubmit} className="space-y-3.5">
                            <div>
                              <label htmlFor="airapay-activation-code" className="hig-label">
                                {isId ? "Kode Aktivasi / Lisensi AiraPay" : "AiraPay Activation Code"}
                              </label>
                              <input
                                id="airapay-activation-code"
                                className="hig-input font-mono uppercase tracking-widest text-center text-[14px] font-semibold"
                                value={activationCode}
                                onChange={(e) => {
                                  if (error) clearError();
                                  setActivationCode(e.target.value.toUpperCase());
                                }}
                                placeholder="AIRA-XXXX-XXXX"
                                autoFocus
                                required
                              />
                            </div>

                            <motion.div whileTap={{ scale: 0.985 }}>
                              <Button
                                type="submit"
                                variant="primary"
                                size="lg"
                                className="w-full justify-center font-semibold"
                                loading={busy}
                                disabled={!activationCode.trim()}
                              >
                                {isId ? "Aktifkan Workspace" : "Activate Workspace"}
                              </Button>
                            </motion.div>
                          </form>
                        </Card>
                      </motion.div>
                    </>
                  ) : (
                    <>
                      <div className="text-center space-y-2.5">
                        <motion.div
                          {...revealMedia(0.02)}
                          className="w-14 h-14 rounded-2xl bg-accent-solid text-white flex items-center justify-center mx-auto shadow-sm"
                        >
                          <Lock className="w-6 h-6 stroke-[2]" aria-hidden="true" />
                        </motion.div>
                        <motion.h1
                          {...revealItem(0.07)}
                          className="text-[24px] font-bold tracking-[-0.02em] text-ink"
                        >
                          {t.welcome.slide4Title}
                        </motion.h1>
                        <motion.p
                          {...revealItem(0.12)}
                          className="text-[13px] text-muted leading-relaxed"
                        >
                          {t.welcome.slide4Desc}
                        </motion.p>
                      </div>

                      {error && (
                        <ErrorBanner message={error} onRetry={clearError} retryLabel={t.app.close} />
                      )}

                      <motion.div {...revealItem(0.16)}>
                        <Card padding="lg" className="space-y-3">
                          <motion.div whileTap={{ scale: 0.985 }}>
                            <Button
                              type="button"
                              variant="secondary"
                              size="lg"
                              className="w-full justify-center font-medium"
                              loading={busy}
                              onClick={() => void handleGoogleSignIn()}
                            >
                              <GoogleGlyph />
                              <span>{busy ? t.auth.waitingBrowser : t.auth.continueGoogle}</span>
                            </Button>
                          </motion.div>
                          <p className="text-[11.5px] text-center text-subtle leading-relaxed">
                            {isId
                              ? "Pemilik baru akan diminta memasukkan Kode Aktivasi AiraPay setelah verifikasi Google."
                              : "First-time owners will be prompted for an AiraPay Activation Code after Google sign-in."}
                          </p>
                        </Card>
                      </motion.div>
                    </>
                  )}
                </motion.section>
              )}
            </AnimatePresence>
          </div>
        </main>

        {/* Bottom macOS Setup Assistant Footer */}
        <footer className="h-16 px-6 border-t border-separator bg-surface flex items-center justify-between shrink-0">
          <div className="min-w-[104px]">
            {step > 0 && (
              <motion.div whileTap={{ scale: 0.97 }} className="inline-block">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => goToStep(step - 1)}
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.welcome.back}</span>
                </Button>
              </motion.div>
            )}
          </div>

          {/* Apple HIG Spring Progress Indicator */}
          <div className="flex items-center gap-1" role="tablist" aria-label="Intro steps">
            {[0, 1, 2, 3].map((idx) => {
              const isCurrent = step === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={isId ? `Langkah ${idx + 1} dari 4` : `Step ${idx + 1} of 4`}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => goToStep(idx)}
                  className="h-8 px-1.5 flex items-center justify-center rounded-md"
                >
                  <span className="relative flex items-center justify-center h-1.5">
                    {isCurrent ? (
                      <motion.span
                        layoutId="airapay-intro-active-pill"
                        transition={STEP_PILL_SPRING}
                        className="block h-1.5 w-6 rounded-full bg-accent"
                      />
                    ) : (
                      <span className="block h-1.5 w-1.5 rounded-full bg-[var(--hig-control-border)] hover:bg-muted transition-colors" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="min-w-[104px] flex justify-end">
            {step < 3 && (
              <motion.div whileTap={{ scale: 0.97 }} className="inline-block">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={() => goToStep(step + 1)}
                >
                  <span>{t.welcome.next}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </motion.div>
            )}
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
