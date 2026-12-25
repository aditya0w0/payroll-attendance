import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { AdminUser, AppConfig, PendingActivation } from "@/domain/models";
import { authService } from "@/services";
import { DomainError } from "@/core/errors";
import { subscribeSessionExpired } from "@/core/transport";

interface AuthContextValue {
  booting: boolean;
  busy: boolean;
  user: AdminUser | null;
  pendingActivation: PendingActivation | null;
  provider: string | null;
  config: AppConfig;
  isNativeDesktop: boolean;
  error: string | null;
  clearError: () => void;
  loginWithGoogle: () => Promise<boolean>;
  activateWithCode: (activationCode: string) => Promise<boolean>;
  cancelActivation: () => void;
  loginWithCredentials: (identifier: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  saveConfig: (next: AppConfig) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEFAULT_CONFIG: AppConfig = {
  apiBaseUrl: "https://airapay-app.vercel.app",
  auth0Domain: "",
  auth0ClientId: "",
  auth0Audience: "",
  callbackPort: 17845,
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [pendingActivation, setPendingActivation] = useState<PendingActivation | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [error, setError] = useState<string | null>(null);
  const authInFlightRef = useRef(false);
  const userRef = useRef<AdminUser | null>(null);
  userRef.current = user;

  // Automatically sign out cleanly if the backend reports 401/expired session during active use
  useEffect(() => {
    return subscribeSessionExpired(() => {
      if (!userRef.current) return;
      userRef.current = null;
      setUser(null);
      setProvider(null);
      setPendingActivation(null);
      const savedLocale =
        localStorage.getItem("airapay_locale") ?? localStorage.getItem("cyberguard_locale");
      setError(
        savedLocale === "id"
          ? "Sesi Anda telah berakhir. Silakan masuk kembali dengan Google."
          : "Your session has expired. Please sign in again with Google."
      );
      void authService.logout().catch(() => {});
    });
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedConfig, session] = await Promise.all([
          authService.getConfig().catch(() => DEFAULT_CONFIG),
          authService.restoreSession().catch(() => ({ authenticated: false, user: null, provider: null })),
        ]);
        if (!active) return;
        setConfig(loadedConfig);
        if (session.authenticated && session.user) {
          setUser(session.user);
          setProvider(session.provider ?? null);
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const loginWithGoogle = useCallback(async () => {
    if (authInFlightRef.current) return false;
    authInFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const session = await authService.loginWithGoogle();
      if (session.pendingActivation) {
        setPendingActivation(session.pendingActivation);
        setUser(null);
        return false;
      }
      setPendingActivation(null);
      setUser(session.user);
      setProvider(session.provider ?? "auth0_google");
      return Boolean(session.authenticated && session.user);
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
      return false;
    } finally {
      authInFlightRef.current = false;
      setBusy(false);
    }
  }, []);

  const activateWithCode = useCallback(
    async (activationCode: string) => {
      if (!pendingActivation || authInFlightRef.current) return false;
      authInFlightRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const session = await authService.activateOwner(
          pendingActivation.activationToken,
          activationCode
        );
        setPendingActivation(null);
        setUser(session.user);
        setProvider(session.provider ?? "auth0_google");
        return Boolean(session.authenticated && session.user);
      } catch (err) {
        const domainErr = DomainError.fromUnknown(err);
        // Only return to Google sign-in if the short-lived activation token expired (401)
        // or the Google account itself is already registered; keep the input open for bad/used keys.
        if (
          domainErr.status === 401 ||
          (domainErr.status === 409 && /already exists|sudah terdaftar/i.test(domainErr.message))
        ) {
          setPendingActivation(null);
        }
        setError(domainErr.message);
        return false;
      } finally {
        authInFlightRef.current = false;
        setBusy(false);
      }
    },
    [pendingActivation]
  );

  const cancelActivation = useCallback(() => {
    setPendingActivation(null);
    setError(null);
  }, []);

  const loginWithCredentials = useCallback(async (identifier: string, password: string) => {
    setBusy(true);
    setError(null);
    try {
      const session = await authService.loginWithCredentials(identifier, password);
      setUser(session.user);
      setProvider(session.provider ?? "credentials");
      return Boolean(session.authenticated && session.user);
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setBusy(true);
    try {
      await authService.logout();
      setUser(null);
      setProvider(null);
    } finally {
      setBusy(false);
    }
  }, []);

  const saveConfig = useCallback(async (next: AppConfig) => {
    const saved = await authService.saveConfig(next);
    setConfig(saved);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        booting,
        busy,
        user,
        pendingActivation,
        provider,
        config,
        isNativeDesktop: authService.isNativeDesktop,
        error,
        clearError,
        loginWithGoogle,
        activateWithCode,
        cancelActivation,
        loginWithCredentials,
        logout,
        saveConfig,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
