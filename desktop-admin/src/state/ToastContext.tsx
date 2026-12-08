import React, { createContext, useCallback, useContext, useState } from "react";
import { AlertCircle, Check, Info } from "lucide-react";

export type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  message: string;
  subtitle?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone, subtitle?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "info", subtitle?: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev, { id, message, subtitle, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, subtitle ? 5000 : 3500);
    },
    []
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed top-4 right-5 z-[1100] flex flex-col gap-2.5 pointer-events-none max-w-[380px]">
        {toasts.map((toast) => {
          const iconBg =
            toast.tone === "success"
              ? "bg-[var(--hig-green-tint)] text-[var(--hig-green)]"
              : toast.tone === "error"
              ? "bg-[var(--hig-red-tint)] text-[var(--hig-red)]"
              : "bg-[var(--hig-accent-tint)] text-[var(--hig-accent)]";

          return (
            <div
              key={toast.id}
              className="pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl bg-[var(--hig-surface)] border border-[var(--hig-border)] shadow-xl"
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${iconBg}`}
              >
                {toast.tone === "success" ? (
                  <Check className="w-4 h-4 stroke-[2.5]" />
                ) : toast.tone === "error" ? (
                  <AlertCircle className="w-4 h-4 stroke-[2.2]" />
                ) : (
                  <Info className="w-4 h-4 stroke-[2.2]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--hig-text)] leading-snug">
                  {toast.message}
                </div>
                {toast.subtitle && (
                  <div className="text-[12px] text-[var(--hig-text-secondary)] leading-snug mt-0.5">
                    {toast.subtitle}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
