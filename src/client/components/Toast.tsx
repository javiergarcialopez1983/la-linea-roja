import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

export interface ToastItem {
  id: string;
  message: string;
  tone: "success" | "error" | "info";
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 left-4 sm:left-auto z-[1200] flex flex-col gap-2 pointer-events-none sm:max-w-sm"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const toneClasses =
          toast.tone === "success"
            ? "bg-slate-900 text-white border-slate-800"
            : toast.tone === "error"
              ? "bg-red-600 text-white border-red-500"
              : "bg-white text-slate-900 border-slate-200";
        const Icon =
          toast.tone === "success"
            ? CheckCircle2
            : toast.tone === "error"
              ? AlertCircle
              : Info;

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto animate-modal-in flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg ${toneClasses}`}
          >
            <Icon className="w-4.5 h-4.5 shrink-0" />
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Cerrar notificación"
              className="p-1 rounded-full opacity-75 hover:opacity-100 transition-opacity cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
