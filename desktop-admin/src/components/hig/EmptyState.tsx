import React from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "./Button";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center flex flex-col items-center justify-center">
      {icon && (
        <div className="w-10 h-10 rounded-xl bg-[var(--hig-pill)] text-[var(--hig-text-secondary)] flex items-center justify-center mb-3">
          {icon}
        </div>
      )}
      <p className="text-[14px] font-medium text-[var(--hig-text)]">{title}</p>
      {description && (
        <p className="text-[12px] text-[var(--hig-text-secondary)] mt-1 max-w-sm">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel = "Retry",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[var(--hig-red-tint)] border border-[var(--hig-red)]/25 text-[13px] text-[var(--hig-red)]">
      <div className="flex items-center gap-2.5">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
