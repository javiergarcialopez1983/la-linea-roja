import { ArrowRight, Flag, MapPin, Route, Trophy } from "lucide-react";
import { formatKm, formatOriginShort, formatSpanishDate } from "../../shared/constants";
import type { AppStateResponse, LegDto } from "../../shared/types";

interface TrophiesViewProps {
  state: AppStateResponse;
  onSelectTrophy: (leg: LegDto) => void;
  onChooseDestination: () => void;
}

export function TrophiesView({
  state,
  onSelectTrophy,
  onChooseDestination,
}: TrophiesViewProps) {
  const { completedLegs, stats, activeLeg } = state;
  const completedDistanceKm =
    completedLegs.reduce((sum, leg) => sum + leg.distanceM, 0) / 1000;

  return (
    <div className="h-full overflow-y-auto bg-[#F8F7F4] px-4 sm:px-8 lg:px-10 pt-6 pb-28 lg:pb-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-mono-tech text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-700">
              Vitrina de etapas
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-[-0.03em] mt-1">
              Trofeos alcanzados
            </h1>
          </div>
          {completedLegs.length > 0 && (
            <div className="flex items-center gap-3 surface-card rounded-2xl px-4 py-2.5">
              <div className="text-xs text-slate-500">
                <strong className="text-slate-900 font-extrabold tabular-nums">
                  {completedLegs.length}
                </strong>{" "}
                {completedLegs.length === 1 ? "destino" : "destinos"}
              </div>
              <span className="h-4 w-px bg-slate-200" />
              <div className="text-xs text-slate-500 tabular-nums">
                <strong className="text-slate-900 font-extrabold">
                  {formatKm(completedDistanceKm)} km
                </strong>{" "}
                cerrados
              </div>
            </div>
          )}
        </div>

        {/* Completed trophies grid */}
        {completedLegs.length === 0 ? (
          <div className="surface-card rounded-3xl p-8 sm:p-12 text-center max-w-xl mx-auto my-8">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600">
              <Trophy className="w-8 h-8" />
            </div>
            <h2 className="mt-5 text-xl font-extrabold text-slate-900 tracking-[-0.02em]">
              Tu primer trofeo está por llegar
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
              Cada destino que completes por carretera quedará grabado aquí y en el mapa con su
              distancia exacta y fecha de llegada, para siempre inmutable.
            </p>
            {!activeLeg ? (
              <button
                type="button"
                onClick={onChooseDestination}
                className="mt-6 h-12 px-6 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-lg shadow-red-600/20 inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                Elegir primer destino
              </button>
            ) : (
              <div className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-[#F8F7F4] border border-slate-900/6 px-4 py-2.5 text-xs font-semibold text-slate-700">
                <Route className="w-4 h-4 text-red-600" />
                En camino hacia <strong className="text-slate-900">{activeLeg.destinationShortName}</strong>{" "}
                (faltan {formatKm(activeLeg.remainingKm)} km)
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {completedLegs.map((leg) => {
              const originShort = formatOriginShort(leg.originName);
              return (
                <button
                  key={leg.id}
                  type="button"
                  onClick={() => onSelectTrophy(leg)}
                  className="group text-left surface-card rounded-3xl p-5 hover:border-amber-300/80 hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between gap-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-200 via-amber-400 to-amber-500 border border-amber-300 flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                      <Trophy className="w-6 h-6 text-amber-950" strokeWidth={2.2} />
                    </div>
                    <span className="font-mono-tech text-[10px] font-bold uppercase tracking-[0.1em] text-amber-800 bg-amber-50 border border-amber-200/70 px-2.5 py-1 rounded-full">
                      Etapa #{leg.orderIndex}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-xl font-extrabold text-slate-900 tracking-[-0.025em] group-hover:text-amber-900 transition-colors">
                      {leg.destinationShortName}
                    </h2>
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">
                        {originShort} <ArrowRight className="w-3 h-3 inline mx-0.5" />{" "}
                        {leg.destinationShortName}
                      </span>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-end justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-slate-400">
                        Distancia
                      </div>
                      <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                        {formatKm(leg.distanceKm)} km
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-slate-400">
                        Llegada
                      </div>
                      <div className="text-xs font-semibold text-slate-700">
                        {leg.completedAt ? formatSpanishDate(leg.completedAt) : "—"}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Total mileage footnote */}
        <div className="rounded-2xl border border-slate-900/6 bg-white/70 px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            Kilómetros totales de toda tu historia:{" "}
            <strong className="text-slate-900 tabular-nums">{formatKm(stats.totalKm)} km</strong> en{" "}
            <strong className="text-slate-900 tabular-nums">{stats.totalSessions}</strong> sesiones.
          </span>
          <span className="text-slate-400">Los trofeos completados son definitivos e inmutables.</span>
        </div>
      </div>
    </div>
  );
}
