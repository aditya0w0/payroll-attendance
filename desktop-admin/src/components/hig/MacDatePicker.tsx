import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";

interface MacDatePickerProps {
  value: string; // YYYY-MM-DD or ""
  onChange: (next: string) => void;
  locale: "en" | "id";
  placeholder?: string;
}

const MONTHS_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const MONTHS_SHORT_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTHS_SHORT_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const DAYS_ID = ["Sn", "Sl", "Rb", "Km", "Jm", "Sb", "Mg"];
const DAYS_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

function parseIsoDate(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  return {
    year: parseInt(m[1], 10),
    month: parseInt(m[2], 10) - 1,
    day: parseInt(m[3], 10),
  };
}

export function MacDatePicker({
  value,
  onChange,
  locale,
  placeholder,
}: MacDatePickerProps) {
  const isId = locale === "id";
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const today = useMemo(() => {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      iso: toIsoDate(now.getFullYear(), now.getMonth(), now.getDate()),
    };
  }, []);

  const parsed = useMemo(() => parseIsoDate(value), [value]);

  const [viewYear, setViewYear] = useState(() => parsed?.year ?? today.year);
  const [viewMonth, setViewMonth] = useState(() => parsed?.month ?? today.month);

  useEffect(() => {
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [parsed]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const list: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < startOffset; i++) {
      list.push({ day: null, iso: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ day: d, iso: toIsoDate(viewYear, viewMonth, d) });
    }
    return list;
  }, [viewYear, viewMonth]);

  const displayLabel = useMemo(() => {
    if (!parsed) {
      return placeholder ?? (isId ? "Semua Tanggal" : "All Dates");
    }
    const shortMonths = isId ? MONTHS_SHORT_ID : MONTHS_SHORT_EN;
    return `${parsed.day} ${shortMonths[parsed.month]} ${parsed.year}`;
  }, [parsed, isId, placeholder]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div ref={wrapperRef} className="relative">
      <div className="h-[38px] inline-flex items-center rounded-lg border border-control-line bg-surface hover:border-accent transition-colors">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="h-full pl-3 pr-2.5 flex items-center gap-2 text-[13px] font-medium text-ink tabular-nums rounded-l-lg"
        >
          <Calendar className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
          <span className={parsed ? "text-ink" : "text-muted"}>
            {displayLabel}
          </span>
        </button>

        {value && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            className="h-full pr-2.5 pl-1 flex items-center text-subtle hover:text-ink rounded-r-lg"
            aria-label={isId ? "Hapus filter tanggal" : "Clear date filter"}
            title={isId ? "Hapus filter tanggal" : "Clear date filter"}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label={isId ? "Pilih tanggal" : "Select date"}
          className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-[272px] rounded-2xl bg-surface border border-line shadow-xl p-3.5 z-[800] select-none"
        >
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={prevMonth}
              aria-label={isId ? "Bulan sebelumnya" : "Previous month"}
              className="w-8 h-8 rounded-lg hover:bg-pill flex items-center justify-center text-muted"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="text-[13px] font-semibold text-ink tabular-nums">
              {(isId ? MONTHS_ID : MONTHS_EN)[viewMonth]} {viewYear}
            </div>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={isId ? "Bulan berikutnya" : "Next month"}
              className="w-8 h-8 rounded-lg hover:bg-pill flex items-center justify-center text-muted"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1">
            {(isId ? DAYS_ID : DAYS_EN).map((d) => (
              <div
                key={d}
                className="text-center text-[10.5px] font-semibold text-subtle py-1"
              >
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell.day || !cell.iso) {
                return <div key={`empty-${idx}`} className="h-8" />;
              }
              const isSelected = cell.iso === value;
              const isToday = cell.iso === today.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso!);
                    setOpen(false);
                  }}
                  className={`h-8 w-8 mx-auto rounded-full text-[12px] font-medium tabular-nums flex items-center justify-center transition-colors ${
                    isSelected
                      ? "bg-accent-solid text-white font-semibold"
                      : isToday
                      ? "ring-1 ring-accent text-accent font-semibold hover:bg-accent-tint"
                      : "text-ink hover:bg-pill"
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 pt-2.5 border-t border-separator flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="text-[12px] font-medium text-muted hover:text-ink px-2 py-1 rounded-lg hover:bg-pill"
            >
              {isId ? "Semua Tanggal" : "All Dates"}
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(today.iso);
                setOpen(false);
              }}
              className="text-[12px] font-semibold text-accent px-2 py-1 rounded-lg hover:bg-accent-tint"
            >
              {isId ? "Hari Ini" : "Today"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
