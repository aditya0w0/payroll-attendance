import React from "react";
import { Loader2 } from "lucide-react";

type ButtonVariant = "primary" | "secondary" | "destructive" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--hig-accent)] hover:bg-[var(--hig-accent-hover)] text-white border border-transparent shadow-xs",
  secondary:
    "bg-[var(--hig-surface)] hover:bg-[var(--hig-surface-alt)] text-[var(--hig-text)] border border-[var(--hig-border)]",
  destructive:
    "bg-[var(--hig-red)] hover:opacity-90 text-white border border-transparent",
  ghost:
    "bg-transparent hover:bg-[var(--hig-pill)] text-[var(--hig-text-secondary)] hover:text-[var(--hig-text)] border border-transparent",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[12px] rounded-[7px]",
  md: "h-9 px-3.5 text-[13px] rounded-[8px]",
  lg: "h-10 px-4 text-[14px] rounded-[10px]",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 font-medium transition-colors duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none select-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
      {children}
    </button>
  );
}
