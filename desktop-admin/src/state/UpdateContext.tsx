import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { UpdateChannel, UpdateInfo, UpdateProgress } from "@/domain/models";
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
  channel: UpdateChannel;
  setChannel: (next: UpdateChannel) => void;
  autoInstallUpdates: boolean;
  setAutoInstallUpdates: (enabled: boolean) => void;
  checkNow: (silent?: boolean, channelOverride?: UpdateChannel) => Promise<void>;
  installNow: (autoRelaunch?: boolean) => Promise<void>;
  openManualDownload: () => Promise<void>;
  relaunchNow: () => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

const AUTO_INSTALL_KEY = "airapay_auto_install_updates_v2";
const UPDATE_CHANNEL_KEY = "airapay_update_channel_v1";

export function UpdateProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [channel, setChannelState] = useState<UpdateChannel>(() => {
    const saved = localStorage.getItem(UPDATE_CHANNEL_KEY);
    return saved === "beta" ? "beta" : "stable";
  });
  const [autoInstallUpdates, setAutoInstallState] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUTO_INSTALL_KEY);
    return saved === null ? false : saved === "true";
  });

  const installingRef = useRef(false);
  const infoRef = useRef<UpdateInfo | null>(null);
  infoRef.current = info;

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

  const openManualDownload = useCallback(async () => {
    const targetUrl =
      infoRef.current?.releaseUrl || "https://github.com/aditya0w0/airapay-releases/releases";
    try {
      await openUrl(targetUrl);
    } catch {
      window.open(targetUrl, "_blank", "noopener,noreferrer");
    }
  }, []);

  const installNow = useCallback(
    async (autoRelaunch = true) => {
      if (installingRef.current) return;

      // If this channel/platform release has no signed OTA artifact, launch direct installer download cleanly
      if (infoRef.current && infoRef.current.canAutoInstall === false) {
        await openManualDownload();
        return;
      }

      installingRef.current = true;
      setDismissedVersion(null);
      setStatus("downloading");
      setError(null);
      try {
        const installed = await updateService.downloadAndInstall(autoRelaunch, channel);
        setStatus(installed ? "ready" : "up_to_date");
      } catch (err) {
        setError(DomainError.fromUnknown(err).message);
        setStatus("error");
      } finally {
        installingRef.current = false;
      }
    },
    [channel, openManualDownload]
  );

  const checkNow = useCallback(
    async (silent = false, channelOverride?: UpdateChannel) => {
      if (!updateService.isSupported) return;
      const activeChannel = channelOverride ?? channel;
      if (!silent) {
        setStatus("checking");
        setError(null);
        setDismissedVersion(null);
      }
      try {
        const res = await updateService.check(activeChannel);
        setInfo(res);
        if (res.available) {
          if (autoInstallUpdates && res.canAutoInstall) {
            await installNow(true);
          } else {
            setStatus("available");
          }
        } else {
          setStatus(silent ? "idle" : "up_to_date");
        }
      } catch (err) {
        if (!silent) {
          setError(DomainError.fromUnknown(err).message);
          setStatus("error");
        }
      }
    },
    [autoInstallUpdates, channel, installNow]
  );

  const setChannel = useCallback(
    (next: UpdateChannel) => {
      setChannelState(next);
      localStorage.setItem(UPDATE_CHANNEL_KEY, next);
      void checkNow(false, next);
    },
    [checkNow]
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
        channel,
        setChannel,
        autoInstallUpdates,
        setAutoInstallUpdates,
        checkNow,
        installNow,
        openManualDownload,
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
    throw new Error("useUpdate must be used inside UpdateProvider");
  }
  return ctx;
}
