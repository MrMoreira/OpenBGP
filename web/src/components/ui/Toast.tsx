"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";

type ToastItem = { id: number; kind: "ok" | "error"; text: string; leaving: boolean };
type ToastApi = { ok: (text: string) => void; error: (text: string) => void };

const ToastContext = createContext<ToastApi | null>(null);

// Lightweight toast stack. Enter animation lives in CSS; exit is a 160ms fade before removal.
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 170);
  }, []);

  const push = useCallback(
    (kind: "ok" | "error", text: string) => {
      const id = ++counter.current;
      setItems((prev) => [...prev.slice(-3), { id, kind, text, leaving: false }]);
      setTimeout(() => dismiss(id), kind === "error" ? 6500 : 3800);
    },
    [dismiss]
  );

  const api = useMemo<ToastApi>(() => ({ ok: (t) => push("ok", t), error: (t) => push("error", t) }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} data-leaving={t.leaving}>
            <Icon name={t.kind === "ok" ? "check" : "alert"} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
