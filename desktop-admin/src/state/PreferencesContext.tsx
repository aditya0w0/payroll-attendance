import React, { createContext, useContext, useEffect, useState } from "react";
import { dictionaries, type Locale } from "@/i18n";
import type { TranslationKeys } from "@/i18n/en";

export type AppearanceMode = "system" | "light" | "dark";

interface PreferencesContextValue {
  appearance: AppearanceMode;
  setAppearance: (mode: AppearanceMode) => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: TranslationKeys;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

const APPEARANCE_KEY = "airapay_appearance";
const LOCALE_KEY = "airapay_locale";
const LEGACY_APPEARANCE_KEY = "cyberguard_appearance";
const LEGACY_LOCALE_KEY = "cyberguard_locale";

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [appearance, setAppearanceState] = useState<AppearanceMode>(() => {
    const saved =
      localStorage.getItem(APPEARANCE_KEY) ?? localStorage.getItem(LEGACY_APPEARANCE_KEY);
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
  });

  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = localStorage.getItem(LOCALE_KEY) ?? localStorage.getItem(LEGACY_LOCALE_KEY);
    return saved === "id" ? "id" : "en";
  });

  const setAppearance = (mode: AppearanceMode) => {
    setAppearanceState(mode);
    localStorage.setItem(APPEARANCE_KEY, mode);
  };

  const setLocale = (nextLocale: Locale) => {
    setLocaleState(nextLocale);
    localStorage.setItem(LOCALE_KEY, nextLocale);
  };

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const isDark = appearance === "dark" || (appearance === "system" && prefersDark);
      root.classList.toggle("dark", isDark);
    };

    applyTheme();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [appearance]);

  return (
    <PreferencesContext.Provider
      value={{
        appearance,
        setAppearance,
        locale,
        setLocale,
        t: dictionaries[locale],
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error("usePreferences must be used within PreferencesProvider");
  }
  return ctx;
}
