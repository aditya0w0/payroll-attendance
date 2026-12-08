import React, { useState } from "react";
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
import { Button } from "@/components/hig/Button";
import { Card } from "@/components/hig/Card";
import { ErrorBanner } from "@/components/hig/EmptyState";
import { SegmentedControl } from "@/components/hig/SegmentedControl";

const WELCOME_SEEN_KEY = "airapay_welcome_seen";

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

  const [step, setStep] = useState<number>(() => {
    const seen = localStorage.getItem(WELCOME_SEEN_KEY) === "true";
    return seen ? 3 : 0;
  });

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCode.trim()) return;
    await activateWithCode(activationCode.trim());
  };

  const markWelcomeSeen = () => {
    localStorage.setItem(WELCOME_SEEN_KEY, "true");
  };

  const goToSignIn = () => {
    markWelcomeSeen();
    setStep(3);
  };

  const handleGoogleSignIn = async () => {
    markWelcomeSeen();
    await loginWithGoogle();
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-[var(--hig-bg)] flex flex-col select-none">
      {/* macOS Top Bar */}
      <header
        data-tauri-drag-region
        className="h-14 px-6 border-b border-[var(--hig-separator)] bg-[var(--hig-surface)] flex items-center justify-between shrink-0"
      >
        <div className="pl-16 flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-[var(--hig-accent)] text-white flex items-center justify-center">
            <Shield className="w-3.5 h-3.5 stroke-[2.2]" />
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
              onClick={goToSignIn}
              className="text-[12px] font-medium text-[var(--hig-text-secondary)] hover:text-[var(--hig-text)] px-2 py-1"
            >
              {t.welcome.skip}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep(0)}
              className="text-[12px] font-medium text-[var(--hig-text-secondary)] hover:text-[var(--hig-text)] px-2 py-1"
            >
              {t.welcome.replayIntro}
            </button>
          )}
        </div>
      </header>

      {/* Main Slide Canvas */}
      <main className="flex-1 overflow-y-auto flex items-center justify-center p-6">
        <div className="w-full max-w-[600px] space-y-6">
          {step === 0 && (
            <div className="text-center space-y-6">
              <div className="space-y-3">
                <div className="w-16 h-16 rounded-[20px] bg-[var(--hig-accent)] text-white flex items-center justify-center mx-auto shadow-md">
                  <Shield className="w-8 h-8 stroke-[2]" />
                </div>
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]">
                  {t.welcome.slide1Badge}
                </span>
                <h1 className="text-[28px] font-bold tracking-tight text-[var(--hig-text)] leading-tight">
                  {t.welcome.slide1Title}
                </h1>
                <p className="text-[14px] text-[var(--hig-text-secondary)] max-w-md mx-auto leading-relaxed">
                  {t.welcome.slide1Desc}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-2">
                <Card padding="sm" className="text-center space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-accent-tint)] text-[var(--hig-accent)] flex items-center justify-center mx-auto">
                    <QrCode className="w-4 h-4" />
                  </div>
                  <div className="text-[12px] font-semibold">{t.welcome.slide1Pill1}</div>
                </Card>
                <Card padding="sm" className="text-center space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-green-tint)] text-[var(--hig-green)] flex items-center justify-center mx-auto">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="text-[12px] font-semibold">{t.welcome.slide1Pill2}</div>
                </Card>
                <Card padding="sm" className="text-center space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-orange-tint)] text-[var(--hig-orange)] flex items-center justify-center mx-auto">
                    <Wallet className="w-4 h-4" />
                  </div>
                  <div className="text-[12px] font-semibold">{t.welcome.slide1Pill3}</div>
                </Card>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-6">
              <div className="text-center space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]">
                  {t.welcome.slide2Badge}
                </span>
                <h1 className="text-[26px] font-bold tracking-tight text-[var(--hig-text)]">
                  {t.welcome.slide2Title}
                </h1>
                <p className="text-[13px] text-[var(--hig-text-secondary)] max-w-md mx-auto leading-relaxed">
                  {t.welcome.slide2Desc}
                </p>
              </div>

              <Card padding="none" className="divide-y divide-[var(--hig-separator)]">
                <div className="p-4 flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-accent-tint)] text-[var(--hig-accent)] flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold">{t.welcome.slide2Item1Title}</div>
                    <div className="text-[12px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
                      {t.welcome.slide2Item1Desc}
                    </div>
                  </div>
                </div>
                <div className="p-4 flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-green-tint)] text-[var(--hig-green)] flex items-center justify-center shrink-0">
                    <QrCode className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold">{t.welcome.slide2Item2Title}</div>
                    <div className="text-[12px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
                      {t.welcome.slide2Item2Desc}
                    </div>
                  </div>
                </div>
                <div className="p-4 flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-[var(--hig-orange-tint)] text-[var(--hig-orange)] flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[13px] font-semibold">{t.welcome.slide2Item3Title}</div>
                    <div className="text-[12px] text-[var(--hig-text-secondary)] mt-0.5 leading-relaxed">
                      {t.welcome.slide2Item3Desc}
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6">
              <div className="text-center space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]">
                  {t.welcome.slide3Badge}
                </span>
                <h1 className="text-[26px] font-bold tracking-tight text-[var(--hig-text)]">
                  {t.welcome.slide3Title}
                </h1>
                <p className="text-[13px] text-[var(--hig-text-secondary)] max-w-md mx-auto leading-relaxed">
                  {t.welcome.slide3Desc}
                </p>
              </div>

              <Card padding="lg" className="space-y-4">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                    <div className="text-[11px] text-[var(--hig-text-secondary)]">
                      {t.welcome.slide3Daily}
                    </div>
                    <div className="text-[16px] font-bold tabular-nums mt-1">Rp150.000</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                    <div className="text-[11px] text-[var(--hig-text-secondary)]">
                      {t.welcome.slide3Deduction}
                    </div>
                    <div className="text-[16px] font-bold tabular-nums text-[var(--hig-red)] mt-1">
                      -Rp2.000
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--hig-green-tint)] border border-[var(--hig-green)]/25">
                    <div className="text-[11px] text-[var(--hig-green)] font-medium">
                      {t.welcome.slide3Net}
                    </div>
                    <div className="text-[16px] font-bold tabular-nums text-[var(--hig-green)] mt-1">
                      Rp148.000
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)] text-[12px] text-[var(--hig-text-secondary)]">
                  <ShieldCheck className="w-4 h-4 text-[var(--hig-green)] shrink-0" />
                  <span>{t.welcome.slide3AuditNote}</span>
                </div>
              </Card>
            </div>
          )}

          {step === 3 && (
            <div className="max-w-[420px] mx-auto space-y-5">
              {pendingActivation ? (
                <>
                  <div className="text-center space-y-2.5">
                    <div className="w-14 h-14 rounded-2xl bg-[var(--hig-accent)] text-white flex items-center justify-center mx-auto shadow-sm">
                      <KeyRound className="w-6 h-6 stroke-[2]" />
                    </div>
                    <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]">
                      {isId ? "Aktivasi Workspace Baru" : "New Workspace Activation"}
                    </span>
                    <h1 className="text-[24px] font-bold tracking-tight text-[var(--hig-text)]">
                      {isId ? "Masukkan Kode Aktivasi" : "Enter Activation Code"}
                    </h1>
                    <p className="text-[13px] text-[var(--hig-text-secondary)] leading-relaxed">
                      {isId
                        ? "Akun Google Anda terverifikasi. Masukkan kode lisensi dari tim AiraPay untuk mengaktifkan workspace bisnis Anda."
                        : "Your Google account is verified. Enter the license code provided by AiraPay to activate your business workspace."}
                    </p>
                  </div>

                  {error && (
                    <ErrorBanner message={error} onRetry={clearError} retryLabel={t.app.close} />
                  )}

                  <Card padding="lg" className="space-y-4">
                    {/* Verified Google Account Pill */}
                    <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--hig-surface-alt)] border border-[var(--hig-separator)]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {pendingActivation.picture ? (
                          <img
                            src={pendingActivation.picture}
                            alt={pendingActivation.name || pendingActivation.email}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-full object-cover border border-[var(--hig-border)] shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-[var(--hig-accent-tint)] text-[var(--hig-accent)] flex items-center justify-center text-[12px] font-bold shrink-0">
                            {(pendingActivation.name || pendingActivation.email)
                              .slice(0, 1)
                              .toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold truncate">
                            {pendingActivation.name || pendingActivation.email}
                          </div>
                          <div className="text-[11px] text-[var(--hig-text-secondary)] truncate">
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
                        className="text-[11.5px] font-medium text-[var(--hig-accent)] hover:underline whitespace-nowrap shrink-0"
                      >
                        {isId ? "Ganti Akun" : "Switch"}
                      </button>
                    </div>

                    <form onSubmit={handleActivateSubmit} className="space-y-3.5">
                      <div>
                        <label className="block text-[12px] font-medium text-[var(--hig-text-secondary)] mb-1.5">
                          {isId ? "Kode Aktivasi / Lisensi AiraPay" : "AiraPay Activation Code"}
                        </label>
                        <input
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
                    </form>
                  </Card>
                </>
              ) : (
                <>
                  <div className="text-center space-y-2.5">
                    <div className="w-14 h-14 rounded-2xl bg-[var(--hig-accent)] text-white flex items-center justify-center mx-auto shadow-sm">
                      <Lock className="w-6 h-6 stroke-[2]" />
                    </div>
                    <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]">
                      {t.welcome.slide4Badge}
                    </span>
                    <h1 className="text-[24px] font-bold tracking-tight text-[var(--hig-text)]">
                      {t.welcome.slide4Title}
                    </h1>
                    <p className="text-[13px] text-[var(--hig-text-secondary)] leading-relaxed">
                      {t.welcome.slide4Desc}
                    </p>
                  </div>

                  {error && (
                    <ErrorBanner message={error} onRetry={clearError} retryLabel={t.app.close} />
                  )}

                  <Card padding="lg" className="space-y-3">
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
                    <p className="text-[11.5px] text-center text-[var(--hig-text-tertiary)] leading-relaxed">
                      {isId
                        ? "Pemilik baru akan diminta memasukkan Kode Aktivasi AiraPay setelah verifikasi Google."
                        : "First-time owners will be prompted for an AiraPay Activation Code after Google sign-in."}
                    </p>
                  </Card>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Bottom macOS Setup Assistant Footer */}
      <footer className="h-16 px-6 border-t border-[var(--hig-separator)] bg-[var(--hig-surface)] flex items-center justify-between shrink-0">
        <div>
          {step > 0 ? (
            <Button type="button" variant="secondary" size="md" onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.welcome.back}</span>
            </Button>
          ) : (
            <div className="w-24" />
          )}
        </div>

        {/* Apple HIG Progress Dots */}
        <div className="flex items-center gap-1.5">
          {[0, 1, 2, 3].map((idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Slide ${idx + 1}`}
              onClick={() => setStep(idx)}
              className={`h-1.5 rounded-full transition-all ${
                step === idx
                  ? "w-6 bg-[var(--hig-accent)]"
                  : "w-1.5 bg-[var(--hig-border)] hover:bg-[var(--hig-text-tertiary)]"
              }`}
            />
          ))}
        </div>

        <div>
          {step < 3 ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => {
                if (step === 2) markWelcomeSeen();
                setStep((s) => s + 1);
              }}
            >
              <span>{t.welcome.next}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          ) : (
            <div className="w-24" />
          )}
        </div>
      </footer>
    </div>
  );
}
