import { useEffect } from "react";
import { ArrowRight, Sparkles, Trophy, X } from "lucide-react";
import { formatKm, formatSpanishDate } from "../../shared/constants";
import type { CelebrationPayload } from "../../shared/types";

interface CelebrationModalProps {
  celebration: CelebrationPayload | null;
  onClose: () => void;
  onChooseNextDestination: () => void;
}

export function CelebrationModal({
  celebration,
  onClose,
  onChooseNextDestination,
}: CelebrationModalProps) {
  useEffect(() => {
    if (!celebration) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [celebration, onClose]);

  if (!celebration) return null;

  const { leg, surplusKm, releasedSessionsCount } = celebration;

  return (
    <div
      className="fixed inset-0 z-[1140] flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="celebration-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-md rounded-3xl bg-white border border-amber-200/80 shadow-2xl overflow-hidden animate-modal-in">
        {/* Subtle floating celebration dots (disabled under prefers-reduced-motion) */}
        <div className="pointer-events-none absolute inset-x-0 top-10 flex justify-around px-10" aria-hidden="true">
          <span className="celebration-spark w-2 h-2 rounded-full bg-amber-400" />
          <span className="celebration-spark w-2 h-2 rounded-full bg-red-500 [animation-delay:120ms]" />
          <span className="celebration-spark w-1.5 h-1.5 rounded-full bg-amber-500 [animation-delay:240ms]" />
          <span className="celebration-spark w-2 h-2 rounded-full bg-red-400 [animation-delay:90ms]" />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar celebración"
          className="absolute top-4 right-4 z-10 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="px-6 pt-9 pb-7 text-center">
          <div className="mx-auto w-20 h-20 rounded-3xl bg-gradient-to-br from-amber-300 via-amber-500 to-amber-700 p-[3px] shadow-xl shadow-amber-600/25">
            <div className="w-full h-full rounded-[21px] bg-gradient-to-br from-amber-100 via-amber-300 to-amber-500 flex items-center justify-center">
              <Trophy className="w-10 h-10 text-amber-950" strokeWidth={2.2} />
            </div>
          </div>

          <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.08em] text-amber-800">
            <Sparkles className="w-3.5 h-3.5" />
            ¡Destino alcanzado!
          </div>

          <h2
            id="celebration-title"
            className="mt-3 text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-[-0.03em]"
          >
            {leg.destinationShortName}
          </h2>

          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Has completado la <strong className="text-slate-900">Etapa #{leg.orderIndex}</strong> (
            <span className="tabular-nums font-semibold">{formatKm(leg.distanceKm)} km</span>) con
            fecha de llegada el{" "}
            <strong className="text-slate-900">
              {leg.completedAt ? formatSpanishDate(leg.completedAt) : "hoy"}
            </strong>
            . Tu trofeo ya queda grabado para siempre en el mapa.
          </p>

          {(surplusKm > 0 || releasedSessionsCount > 0) && (
            <div className="mt-5 rounded-2xl bg-[#F8F7F4] border border-slate-900/6 px-4 py-3 text-sm text-slate-700">
              {surplusKm > 0 && (
                <div>
                  Sobrante guardado:{" "}
                  <strong className="text-red-600 tabular-nums">+{formatKm(surplusKm, "auto")} km</strong>{" "}
                  listos para tu siguiente destino.
                </div>
              )}
              {releasedSessionsCount > 0 && (
                <div className="mt-1 text-xs text-slate-500">
                  {releasedSessionsCount === 1
                    ? "1 sesión posterior quedó pendiente para el siguiente tramo."
                    : `${releasedSessionsCount} sesiones posteriores quedaron pendientes para el siguiente tramo.`}
                </div>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onChooseNextDestination}
              className="w-full h-12 px-5 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-lg shadow-red-600/20 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              Elegir siguiente destino
              <ArrowRight className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-11 px-5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-sm font-semibold transition-colors cursor-pointer"
            >
              Ver trofeo en el mapa
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
