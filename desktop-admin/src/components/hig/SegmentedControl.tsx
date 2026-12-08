export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
}: SegmentedControlProps<T>) {
  return (
    <div className="inline-flex p-1 rounded-xl bg-[var(--hig-pill)] border border-[var(--hig-separator)]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 font-medium rounded-[9px] transition-colors select-none whitespace-nowrap ${
              size === "sm" ? "px-2.5 py-1 text-[11px]" : "px-3.5 py-1.5 text-[12px]"
            } ${
              active
                ? "bg-[var(--hig-surface)] text-[var(--hig-text)] shadow-xs border border-[var(--hig-border)]"
                : "text-[var(--hig-text-secondary)] hover:text-[var(--hig-text)] border border-transparent"
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === "number" && opt.count > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--hig-red)] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
