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
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter" && filtered[selectedIndex]) {
        e.preventDefault();
        filtered[selectedIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, filtered, selectedIndex]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-start justify-center pt-[16vh] px-4 bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={placeholder}
        className="w-full max-w-lg bg-surface border border-line rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-separator focus-within:ring-2 focus-within:ring-inset focus-within:ring-accent">
          <Search className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
          <input
            autoFocus
            aria-label={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="w-full bg-transparent text-[14px] text-ink placeholder:text-subtle focus:outline-none"
          />
          <kbd className="text-[11px] px-1.5 py-0.5 rounded bg-pill text-muted font-mono">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5" role="listbox" aria-label={placeholder}>
          {filtered.length === 0 ? (
            <div className="py-8 px-4 text-center text-[13px] text-muted">
              No matching commands for &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left transition-colors ${
                    active
                      ? "bg-accent-solid text-white"
                      : "text-ink hover:bg-pill"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span aria-hidden="true" className={active ? "text-white" : "text-muted"}>
                      {item.icon}
                    </span>
                    <div>
                      <div className="text-[13px] font-medium">{item.label}</div>
                      <div className={`text-[11px] ${active ? "text-white/90" : "text-subtle"}`}>
                        {item.group}
                      </div>
                    </div>
                  </div>
                  {item.shortcut && (
                    <kbd
                      className={`text-[11px] px-1.5 py-0.5 rounded font-mono ${
                        active ? "bg-white/20 text-white" : "bg-pill text-muted"
                      }`}
                    >
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
