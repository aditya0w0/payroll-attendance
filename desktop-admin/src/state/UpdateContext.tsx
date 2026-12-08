import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { UpdateInfo, UpdateProgress } from "@/domain/models";
import { updateService } from "@/services";
import { DomainError } from "@/core/errors";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "up_to_date"
  | "error";

interface UpdateContextValue {
  status: UpdateStatus;
  info: UpdateInfo | null;
  progress: UpdateProgress | null;
  error: string | null;
  dismissed: boolean;
  dismissNotification: () => void;
  autoInstallUpdates: boolean;
  setAutoInstallUpdates: (enabled: boolean) => void;
  checkNow: (silent?: boolean) => Promise<void>;
  installNow: (autoRelaunch?: boolean) => Promise<void>;
  relaunchNow: () => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

const AUTO_INSTALL_KEY = "airapay_auto_install_updates_v2";

export function UpdateProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [autoInstallUpdates, setAutoInstallState] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUTO_INSTALL_KEY);
    return saved === null ? false : saved === "true";
  });

  const installingRef = useRef(false);

  const setAutoInstallUpdates = (enabled: boolean) => {
    setAutoInstallState(enabled);
    localStorage.setItem(AUTO_INSTALL_KEY, String(enabled));
  };

  const dismissNotification = useCallback(() => {
    setDismissedVersion(info?.version ?? "__dismissed__");
  }, [info?.version]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    updateService
      .subscribeProgress((p) => setProgress(p))
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const installNow = useCallback(async (autoRelaunch = true) => {
    if (installingRef.current) return;
    installingRef.current = true;
    setDismissedVersion(null);
    setStatus("downloading");
    setError(null);
    try {
      const installed = await updateService.downloadAndInstall(autoRelaunch);
      setStatus(installed ? "ready" : "up_to_date");
    } catch (err) {
      setError(DomainError.fromUnknown(err).message);
      setStatus("error");
    } finally {
      installingRef.current = false;
    }
  }, []);

  const checkNow = useCallback(
    async (silent = false) => {
      if (!updateService.isSupported) return;
      if (!silent) {
        setStatus("checking");
        setError(null);
        setDismissedVersion(null);
      }
      try {
        const res = await updateService.check();
        setInfo(res);
        if (res.available) {
          if (autoInstallUpdates) {
            await installNow(true);
          } else {
            setStatus("available");
          }
        } else if (!silent) {
          setStatus("up_to_date");
        }
      } catch (err) {
        if (!silent) {
          setError(DomainError.fromUnknown(err).message);
          setStatus("error");
        }
      }
    },
    [autoInstallUpdates, installNow]
  );

  const relaunchNow = useCallback(async () => {
    await updateService.relaunch();
  }, []);

  useEffect(() => {
    if (!updateService.isSupported) return;
    const bootTimer = setTimeout(() => {
      void checkNow(true);
    }, 3000);
    const interval = setInterval(() => {
      void checkNow(true);
    }, 30 * 60 * 1000);
    return () => {
      clearTimeout(bootTimer);
      clearInterval(interval);
    };
  }, [checkNow]);

  const dismissed = Boolean(
    dismissedVersion && dismissedVersion === (info?.version ?? "__dismissed__")
  );

  return (
    <UpdateContext.Provider
      value={{
        status,
        info,
        progress,
        error,
        dismissed,
        dismissNotification,
        autoInstallUpdates,
        setAutoInstallUpdates,
        checkNow,
        installNow,
        relaunchNow,
      }}
    >
      {children}
    </UpdateContext.Provider>
  );
}

export function useUpdate(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    throw new Error("useUpdate must be used within UpdateProvider");
  }
  return ctx;
}
