"use client";

import { useSearchParams } from "next/navigation";
import { CopyJoinCodeButton } from "./CopyJoinCodeButton";

export function JoinCodeCard() {
  const searchParams = useSearchParams();
  const rawCode = (searchParams.get("code") || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 32);

  if (!rawCode) return null;

  return (
    <div className="rounded-2xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1c1c1e] p-5 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-[#59595e] dark:text-[#aeaeb2] font-medium">
          Kode Gabung Toko
        </div>
        <div className="text-xl font-bold font-mono tracking-wider text-[#0062c4] dark:text-[#409cff] mt-0.5 truncate">
          {rawCode}
        </div>
      </div>
      <CopyJoinCodeButton code={rawCode} />
    </div>
  );
}
