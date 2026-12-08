"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

export function EmployeeSignOutButton() {
  const [busy, setBusy] = useState(false);

  const handleSignOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (typeof window !== "undefined") {
        try {
          sessionStorage.removeItem("cg_employee_dashboard_cache");
          sessionStorage.removeItem("cg_employee_history_cache");
        } catch {}
      }
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    } finally {
      window.location.href = "/login";
    }
  };

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={busy}
      className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-xs disabled:opacity-50"
      title="Keluar"
      aria-label="Sign Out"
    >
      <LogOut className="w-4 h-4" />
    </button>
  );
}
