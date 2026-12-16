"use client";

import { useState } from "react";

export function CopyJoinCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#0071e3] text-white hover:bg-[#0062c4] transition-colors shrink-0 cursor-pointer"
    >
      {copied ? "Tersalin ✓" : "Salin Kode"}
    </button>
  );
}
