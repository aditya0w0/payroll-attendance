import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Input, Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export { Input, Select, Textarea, Label };

export function Field({
  label,
  hint,
  htmlFor,
  className,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}) {
  const autoId = useId();
  let resolvedId = htmlFor;
  let boundChild = children;

  if (!resolvedId && isValidElement(children)) {
    const props = (children as ReactElement<{ id?: string }>).props;
    if (props?.id) {
      resolvedId = props.id;
    } else if (
      children.type === "input" ||
      children.type === "select" ||
      children.type === "textarea" ||
      children.type === Input ||
      children.type === Select ||
      children.type === Textarea
    ) {
      resolvedId = autoId;
      boundChild = cloneElement(children as ReactElement<{ id?: string }>, { id: autoId });
    }
  }

  return (
    <div className={className}>
      <Label htmlFor={resolvedId}>{label}</Label>
      {boundChild}
      {hint && <p className="mt-1 text-[11.5px] text-subtle leading-snug">{hint}</p>}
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
