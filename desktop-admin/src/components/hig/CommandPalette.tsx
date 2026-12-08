import React, { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  icon?: React.ReactNode;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  items,
  placeholder,
}: {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
  placeholder: string;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-start justify-center pt-[16vh] px-4 bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-[var(--hig-surface)] border border-[var(--hig-border)] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--hig-separator)]">
          <Search className="w-4 h-4 text-[var(--hig-text-secondary)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="w-full bg-transparent text-[14px] text-[var(--hig-text)] placeholder:text-[var(--hig-text-tertiary)] outline-none"
          />
          <kbd className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--hig-pill)] text-[var(--hig-text-secondary)] font-mono">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--hig-text-secondary)]">
              —
            </div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  item.onSelect();
                  onClose();
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-left hover:bg-[var(--hig-accent)] hover:text-white group transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-[var(--hig-text-secondary)] group-hover:text-white">
                    {item.icon}
                  </span>
                  <div>
                    <div className="text-[13px] font-medium">{item.label}</div>
                    <div className="text-[11px] text-[var(--hig-text-tertiary)] group-hover:text-white/75">
                      {item.group}
                    </div>
                  </div>
                </div>
                {item.shortcut && (
                  <kbd className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--hig-pill)] text-[var(--hig-text-secondary)] group-hover:bg-white/20 group-hover:text-white font-mono">
                    {item.shortcut}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
