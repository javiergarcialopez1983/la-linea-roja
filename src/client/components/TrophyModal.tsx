import { useEffect } from "react";
import { Calendar, MapPin, Navigation, Route, Trophy, X } from "lucide-react";
import { formatKm, formatOriginShort, formatSpanishDate } from "../../shared/constants";
import type { LegDto } from "../../shared/types";

interface TrophyModalProps {
  leg: LegDto | null;
  onClose: () => void;
  onFocusOnMap?: (leg: LegDto) => void;
}

export function TrophyModal({ leg, onClose, onFocusOnMap }: TrophyModalProps) {
  useEffect(() => {
    if (!leg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leg, onClose]);

  if (!leg) return null;

  const originShort = formatOriginShort(leg.originName);

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/45 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trophy-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white border border-slate-900/10 shadow-2xl overflow-hidden animate-sheet-in sm:animate-modal-in">
        {/* Warm gold commemorative header */}
        <div className="relative px-6 pt-7 pb-6 bg-gradient-to-b from-amber-50/90 via-amber-50/40 to-white border-b border-amber-200/50">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar trofeo"
            className="absolute top-4 right-4 w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white/80 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex flex-col items-center text-center">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-300 via-amber-500 to-amber-700 p-[2px] shadow-lg shadow-amber-700/20">
              <div className="w-full h-full rounded-[14px] bg-gradient-to-br from-amber-200 via-amber-400 to-amber-500 flex items-center justify-center">
                <Trophy className="w-8 h-8 text-amber-950" strokeWidth={2.2} />
              </div>
            </div>

            <div className="mt-4 font-mono-tech text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-800 bg-amber-100/80 border border-amber-300/60 px-3 py-1 rounded-full">
              Etapa #{leg.orderIndex} · Completada
            </div>

            <h2
              id="trophy-modal-title"
              className="mt-3 text-2xl font-extrabold text-slate-900 tracking-[-0.03em] leading-tight"
            >
              {leg.destinationShortName}
            </h2>
            <p className="mt-1 text-xs text-slate-500 max-w-xs line-clamp-2">{leg.destinationName}</p>
          </div>
        </div>

        {/* Route plaque details */}
        <div className="px-6 py-5 space-y-4">
          <div className="flex items-center gap-3 rounded-2xl bg-[#F8F7F4] border border-slate-900/6 p-4">
            <div className="flex flex-col items-center gap-1 shrink-0 py-0.5">
              <span className="w-2.5 h-2.5 rounded-full border-2 border-slate-900 bg-white" />
              <span className="w-[2px] h-7 bg-red-600/80 rounded-full" />
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-amber-200" />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  Origen del tramo
                </div>
                <div className="text-sm font-semibold text-slate-900 truncate">{originShort}</div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  Destino alcanzado
                </div>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {leg.destinationShortName}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-900/8 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-400">
                <Route className="w-3.5 h-3.5 text-red-600" />
                Distancia
              </div>
              <div className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums tracking-[-0.02em]">
                {formatKm(leg.distanceKm)} <span className="text-sm font-semibold text-slate-500">km</span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-900/8 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-400">
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                Llegada
              </div>
              <div className="mt-1.5 text-[15px] font-bold text-slate-900 leading-snug">
                {leg.completedAt ? formatSpanishDate(leg.completedAt) : "—"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 px-1">
            <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span className="font-mono-tech">
              {leg.destinationLat.toFixed(4)}° N, {Math.abs(leg.destinationLng).toFixed(4)}°{" "}
              {leg.destinationLng >= 0 ? "E" : "O"}
            </span>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
            {onFocusOnMap && (
              <button
                type="button"
                onClick={() => onFocusOnMap(leg)}
                className="flex-1 h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Navigation className="w-4 h-4 text-red-600" />
                Ver en el mapa
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 px-4 rounded-xl bg-slate-900 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
