"use client";

import { useState } from "react";

export function CopyJoinCodeButton({ code }: { code: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 2000);
    } catch {
      setStatus("error");
      window.setTimeout(() => setStatus("idle"), 2500);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-live="polite"
      className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold bg-[#0062c4] text-white hover:bg-[#0052a3] active:scale-[0.98] transition-colors shrink-0"
    >
      {status === "copied"
        ? "Tersalin"
        : status === "error"
        ? "Gagal menyalin"
        : "Salin Kode"}
    </button>
  );
}
