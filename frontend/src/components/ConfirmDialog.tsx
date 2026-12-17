import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../lib/focusTrap";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

const TONE_CLASS: Record<NonNullable<ConfirmDialogProps["tone"]>, string> = {
  danger: "bg-red-600 hover:bg-red-700 text-white",
  warning: "bg-amber-400 hover:bg-amber-300 text-ink",
  primary: "bg-teal-700 hover:bg-teal-800 text-white",
};

/** Modal konfirmasi standar dengan dukungan tombol Esc dan status loading. */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Ya, Lanjutkan",
  cancelLabel = "Batal",
  tone = "primary",
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Fokus awal jatuh ke tombol pertama (Batal) agar Enter tidak terpicu ke aksi destruktif;
  // Tab berputar di dalam dialog dan fokus kembali ke pemicu saat tutup (lib/focusTrap).
  useFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[150] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm"
        onClick={() => { if (!busy) onCancel(); }}
      />
      <div className="flex min-h-full items-center justify-center p-4">
      <div ref={dialogRef} className="relative w-full max-w-md rounded-xl border border-slate-900/10 bg-surface p-5 shadow-pop animate-fadeIn">
        <h3 id="confirm-dialog-title" className="text-base font-bold text-slate-900">
          {title}
        </h3>
        <p className="mt-2 text-sm text-slate-700 leading-relaxed">{message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-secondary px-5"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-bold transition-colors disabled:opacity-50 ${TONE_CLASS[tone]}`}
          >
            {busy ? "Memproses..." : confirmLabel}
          </button>
        </div>
      </div>
      </div>
    </div>,
    document.body
  );
}
