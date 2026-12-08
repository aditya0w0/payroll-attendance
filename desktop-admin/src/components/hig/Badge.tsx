import React from "react";

export type BadgeTone = "neutral" | "green" | "orange" | "red" | "blue" | "purple";

const TONE_MAP: Record<BadgeTone, string> = {
  neutral: "bg-[var(--hig-pill)] text-[var(--hig-text-secondary)]",
  green: "bg-[var(--hig-green-tint)] text-[var(--hig-green)]",
  orange: "bg-[var(--hig-orange-tint)] text-[var(--hig-orange)]",
  red: "bg-[var(--hig-red-tint)] text-[var(--hig-red)]",
  blue: "bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]",
  purple: "bg-purple-500/12 text-purple-600 dark:text-purple-400",
};

export function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
}) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight tabular-nums whitespace-nowrap ${TONE_MAP[tone]}`}
    >
      {children}
    </span>
  );
}
