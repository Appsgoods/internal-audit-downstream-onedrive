import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TOAST_EVENT, type ToastPayload } from "../lib/toast";
import AppIcon, { type IconName } from "./icons";

type Toast = ToastPayload & { id: number; leaving?: boolean; run: number };

const DURATION_MS = 6000;
const MAX_TOASTS = 4;

// Latar SOLID pekat per jenis (bukan tint transparan): toast melayang di atas
// konten/foto apa pun, jadi teks harus selalu terbaca penuh — plus strip aksen,
// label status, dan bar sisa waktu agar terasa hidup, bukan kaku.
const KIND: Record<
  string,
  { label: string; card: string; accent: string; badge: string; labelCls: string; bar: string; icon: IconName }
> = {
  success: {
    label: "Berhasil",
    card: "border-emerald-200 bg-emerald-50",
    accent: "bg-emerald-500",
    badge: "border-emerald-200 bg-emerald-100 text-emerald-800",
    labelCls: "text-emerald-800",
    bar: "bg-emerald-500",
    icon: "check",
  },
  error: {
    label: "Gagal",
    card: "border-red-200 bg-red-50",
    accent: "bg-red-500",
    badge: "border-red-200 bg-red-100 text-red-800",
    labelCls: "text-red-800",
    bar: "bg-red-500",
    icon: "alert",
  },
  info: {
    label: "Informasi",
    card: "border-teal-200 bg-white",
    accent: "bg-teal-600",
    badge: "border-teal-200 bg-teal-100 text-teal-800",
    labelCls: "text-teal-800",
    bar: "bg-teal-600",
    icon: "info",
  },
};

export default function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef(new Map<number, number>());
  const exitTimersRef = useRef(new Map<number, number>());

  function remove(id: number) {
    const exit = exitTimersRef.current.get(id);
    if (exit) window.clearTimeout(exit);
    exitTimersRef.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  function dismiss(id: number) {
    const timer = timersRef.current.get(id);
    if (timer) window.clearTimeout(timer);
    timersRef.current.delete(id);
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    exitTimersRef.current.set(id, window.setTimeout(() => remove(id), 260));
  }

  // (Re)arm timer sekaligus restart progress bar via kenaikan `run`
  // agar bar dan timer selalu sinkron setelah hover berakhir.
  function armTimer(id: number) {
    const existing = timersRef.current.get(id);
    if (existing) window.clearTimeout(existing);
    timersRef.current.set(id, window.setTimeout(() => dismiss(id), DURATION_MS));
    setToasts((prev) => prev.map((t) => (t.id === id && !t.leaving ? { ...t, run: t.run + 1 } : t)));
  }

  useEffect(() => {
    function onToast(event: Event) {
      const detail = (event as CustomEvent<ToastPayload>).detail;
      if (!detail) return;
      const id = Date.now() + Math.random();
      setToasts((prev) => {
        let next = [...prev, { ...detail, id, leaving: false, run: 0 }];
        while (next.length > MAX_TOASTS) {
          const dropped = next.shift();
          if (!dropped) break;
          const timer = timersRef.current.get(dropped.id);
          if (timer) window.clearTimeout(timer);
          timersRef.current.delete(dropped.id);
        }
        return next;
      });
      armTimer(id);
    }
    window.addEventListener(TOAST_EVENT, onToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      for (const timer of timersRef.current.values()) window.clearTimeout(timer);
      timersRef.current.clear();
      for (const timer of exitTimersRef.current.values()) window.clearTimeout(timer);
      exitTimersRef.current.clear();
    };
  }, []);

  // Portal ke <body> agar toast selalu di lapisan paling atas — tidak terperangkap
  // stacking context wrapper konten (animasi fadeIn) dan tidak tertutup drawer
  // Detail Temuan (portal z-100) maupun modal lain (maks. z-150).
  return createPortal(
    <div
      className="pointer-events-none fixed right-4 top-4 z-[300] flex w-[min(92vw,340px)] flex-col gap-2"
      aria-label="Notifikasi sistem"
    >
      {toasts.map((t) => {
        const k = KIND[t.kind] ?? KIND.info;
        return (
          <div
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            onClick={() => { if (!t.leaving) dismiss(t.id); }}
            title="Klik untuk menutup"
            onMouseEnter={() => {
              if (t.leaving) return;
              const timer = timersRef.current.get(t.id);
              if (timer) window.clearTimeout(timer);
              timersRef.current.delete(t.id);
            }}
            onMouseLeave={() => {
              if (t.leaving) return;
              armTimer(t.id);
            }}
            className={`pointer-events-auto group relative cursor-pointer overflow-hidden rounded-xl border shadow-pop ${
              t.leaving ? "animate-toastOut" : "animate-toastIn"
            } ${k.card}`}
          >
            <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${k.accent}`} />
            <div className="flex items-start gap-2.5 py-2.5 pl-4 pr-1.5">
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${k.badge}`}
              >
                <AppIcon name={k.icon} className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className={`text-2xs font-bold uppercase tracking-[0.1em] ${k.labelCls}`}>{k.label}</div>
                <p className="mt-0.5 break-words text-sm leading-snug text-slate-800">{t.message}</p>
              </div>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); if (!t.leaving) dismiss(t.id); }}
                aria-label="Tutup notifikasi"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-900/[0.08] hover:text-slate-900"
              >
                <AppIcon name="x" className="h-4 w-4" />
              </button>
            </div>
            {/* Bar sisa waktu — berhenti saat hover, sinkron dengan timer JS */}
            <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-slate-900/[0.08]">
              <div
                key={t.run}
                className={`h-full origin-left animate-toastBar ${k.bar} ${
                  t.leaving ? "[animation-play-state:paused]" : "group-hover:[animation-play-state:paused]"
                }`}
                style={{ animationDuration: `${DURATION_MS}ms` }}
              />
            </div>
          </div>
        );
      })}
    </div>,
    document.body
  );
}
