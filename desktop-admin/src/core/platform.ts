export const isMacOS =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export function formatShortcut(key: string): string {
  return isMacOS ? `⌘${key}` : `Ctrl+${key}`;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Enters or exits OS-level fullscreen cleanly on Tauri desktop (macOS/Windows)
 * with graceful fallback to the standard DOM Fullscreen API in browser preview.
 */
export async function setAppFullscreen(enabled: boolean): Promise<void> {
  if (isTauriRuntime()) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setFullscreen(enabled);
      return;
    } catch {
      // Fall back to DOM fullscreen if window capability is unavailable
    }
  }
  if (typeof document === "undefined") return;
  try {
    if (enabled && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else if (!enabled && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    // Ignore browser fullscreen policy rejections
  }
}
