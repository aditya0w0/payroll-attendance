import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Input, Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export { Input, Select, Textarea, Label };

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <Label>{label}</Label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-subtle leading-snug">{hint}</p>}
    </div>
  );
}

export function SettingRow({
  title,
  description,
  badge,
  action,
  className,
}: {
  title: string;
  description?: ReactNode;
  badge?: ReactNode;
  action: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("hig-row", className)}>
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13.5px] font-semibold text-ink">{title}</span>
          {badge}
        </div>
        {description && (
          <div className="text-[12.5px] text-muted mt-0.5 leading-relaxed">{description}</div>
        )}
      </div>
      <div className="shrink-0 flex items-center gap-3">{action}</div>
    </div>
  );
}
