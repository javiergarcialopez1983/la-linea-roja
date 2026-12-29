import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Footprints,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Trophy,
  Zap,
} from "lucide-react";
import {
  currentYearMonth,
  formatKm,
  formatMonthTitle,
  formatPercent,
  formatSpanishDate,
  todayIsoDate,
} from "../../shared/constants";
import type { AppStateResponse, SessionDto, SessionsListResponse } from "../../shared/types";
import { ApiError, fetchSessionsByMonth } from "../lib/api";

interface CalendarViewProps {
  state: AppStateResponse;
  refreshToken: number;
  onNewSession: () => void;
  onEditSession: (session: SessionDto) => void;
  onDeleteSession: (session: SessionDto) => void;
}

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"] as const;

function shiftMonth(yearMonth: string, delta: number): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function CalendarView({
  state,
  refreshToken,
  onNewSession,
  onEditSession,
  onDeleteSession,
}: CalendarViewProps) {
  const today = todayIsoDate();
  const [month, setMonth] = useState(currentYearMonth());
  const [selectedDate, setSelectedDate] = useState(today);
  const [data, setData] = useState<SessionsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchSessionsByMonth(month)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "No se pudieron cargar las sesiones del mes.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month, refreshToken]);

  const calendarCells = useMemo(() => {
    const [year, m] = month.split("-").map(Number);
    const firstDay = new Date(Date.UTC(year, m - 1, 1));
    const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
    // Convert Sunday=0..Saturday=6 to Monday=0..Sunday=6
    const startOffset = (firstDay.getUTCDay() + 6) % 7;

    const cells: Array<{ date: string | null; day: number | null }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ date: null, day: null });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({
        date: `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        day,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ date: null, day: null });
    }
    return cells;
  }, [month]);

  const sessionsByDate = useMemo(() => {
    const map = new Map<
      string,
      { totalM: number; hasRun: boolean; hasWalk: boolean; items: SessionDto[] }
    >();
    for (const s of data?.sessions ?? []) {
      const entry = map.get(s.sessionDate) ?? {
        totalM: 0,
        hasRun: false,
        hasWalk: false,
        items: [],
      };
      entry.totalM += s.distanceM;
      if (s.activityType === "run") entry.hasRun = true;
      else entry.hasWalk = true;
      entry.items.push(s);
      map.set(s.sessionDate, entry);
    }
    return map;
  }, [data]);

  const selectedSessions = sessionsByDate.get(selectedDate)?.items ?? [];
  const { stats, journey, activeLeg } = state;

  return (
    <div className="h-full overflow-y-auto bg-[#F8F7F4] px-4 sm:px-8 lg:px-10 pt-6 pb-28 lg:pb-10">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-mono-tech text-[11px] font-semibold uppercase tracking-[0.12em] text-red-600">
              Diario de ruta
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-[-0.03em] mt-1">
              Calendario y estadísticas
            </h1>
          </div>
          <button
            type="button"
            onClick={onNewSession}
            className="h-11 px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-md shadow-red-600/20 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4.5 h-4.5" />
            Registrar sesión
          </button>
        </div>

        {/* Summary Stats Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="surface-card rounded-2xl p-4 sm:p-5">
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
              Total acumulado
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-[-0.03em]">
              {formatKm(stats.totalKm)}
              <span className="text-sm font-semibold text-slate-400 ml-1">km</span>
            </div>
            <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
              {stats.totalSessions} {stats.totalSessions === 1 ? "sesión" : "sesiones"}
            </div>
          </div>

          <div className="surface-card rounded-2xl p-4 sm:p-5">
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
              Correr / Andar
            </div>
            <div className="mt-2 flex items-baseline gap-2 tabular-nums">
              <span className="text-lg font-extrabold text-red-600">{stats.runSessions}</span>
              <span className="text-xs text-slate-400">corr.</span>
              <span className="text-slate-300">/</span>
              <span className="text-lg font-extrabold text-teal-600">{stats.walkSessions}</span>
              <span className="text-xs text-slate-400">and.</span>
            </div>
            <div className="mt-2 text-xs text-slate-500 tabular-nums">
              {formatKm(stats.runKm)} km · {formatKm(stats.walkKm)} km
            </div>
          </div>

          <div className="surface-card rounded-2xl p-4 sm:p-5">
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
              Tramo actual
            </div>
            {activeLeg ? (
              <>
                <div className="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums tracking-[-0.03em]">
                  {formatPercent(activeLeg.percent)}
                  <span className="text-sm font-semibold text-slate-400 ml-1">%</span>
                </div>
                <div className="mt-1.5 text-xs text-slate-500 truncate tabular-nums">
                  Faltan {formatKm(activeLeg.remainingKm)} km a {activeLeg.destinationShortName}
                </div>
              </>
            ) : (
              <>
                <div className="mt-2 text-base font-bold text-slate-500">Sin destino</div>
                <div className="mt-1.5 text-xs text-slate-500 truncate">
                  {stats.unassignedAvailableM > 0
                    ? `+${formatKm(stats.unassignedAvailableKm, "auto")} km disponibles`
                    : journey.currentPlaceLabel}
                </div>
              </>
            )}
          </div>

          <div className="surface-card rounded-2xl p-4 sm:p-5">
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
              Destinos alcanzados
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-500" />
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-[-0.03em]">
                {stats.completedCount}
              </span>
            </div>
            <div className="mt-1.5 text-xs text-slate-500 truncate">
              Posición: {journey.currentPlaceLabel}
            </div>
          </div>
        </div>

        {/* Main Calendar + Day Detail Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Monthly Grid */}
          <div className="xl:col-span-7 surface-card rounded-3xl p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2 mb-5">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 tracking-[-0.02em]">
                  {formatMonthTitle(month)}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {data
                    ? `${formatKm(data.monthTotalKm, "auto")} km en ${data.monthCount} ${data.monthCount === 1 ? "sesión" : "sesiones"}`
                    : "Cargando resumen…"}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMonth(currentYearMonth());
                    setSelectedDate(todayIsoDate());
                  }}
                  className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Hoy
                </button>
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, -1))}
                  aria-label="Mes anterior"
                  className="w-9 h-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, 1))}
                  aria-label="Mes siguiente"
                  className="w-9 h-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4.5 h-4.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 mb-2">
              {WEEKDAYS.map((day) => (
                <div
                  key={day}
                  className="text-center text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 py-1"
                >
                  {day}
                </div>
              ))}
            </div>

            {error ? (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
                {error}
              </div>
            ) : (
              <div className={`grid grid-cols-7 gap-1.5 ${loading ? "opacity-60" : ""} transition-opacity`}>
                {calendarCells.map((cell, idx) => {
                  if (!cell.date || cell.day === null) {
                    return <div key={`empty-${idx}`} className="h-14 sm:h-16" />;
                  }
                  const info = sessionsByDate.get(cell.date);
                  const isToday = cell.date === today;
                  const isSelected = cell.date === selectedDate;

                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => setSelectedDate(cell.date!)}
                      className={`h-14 sm:h-16 rounded-2xl border p-1.5 flex flex-col items-center justify-between transition-all cursor-pointer ${
                        isSelected
                          ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                          : isToday
                            ? "border-red-300 bg-red-50/70 text-red-900"
                            : info
                              ? "border-slate-200/90 bg-[#F8F7F4] text-slate-900 hover:border-slate-300"
                              : "border-transparent bg-transparent text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <span className="text-xs font-bold tabular-nums leading-none mt-0.5">
                        {cell.day}
                      </span>
                      {info ? (
                        <div className="flex flex-col items-center gap-0.5 w-full">
                          <span
                            className={`text-[10px] font-bold tabular-nums leading-none ${
                              isSelected ? "text-amber-300" : "text-slate-800"
                            }`}
                          >
                            {formatKm(info.totalM / 1000, "auto")}
                          </span>
                          <div className="flex items-center gap-1">
                            {info.hasRun && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isSelected ? "bg-red-400" : "bg-red-600"
                                }`}
                              />
                            )}
                            {info.hasWalk && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isSelected ? "bg-teal-300" : "bg-teal-600"
                                }`}
                              />
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="h-3" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center gap-5 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-red-600" /> Correr
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-teal-600" /> Andar
              </span>
            </div>
          </div>

          {/* Selected Day Detail */}
          <div className="xl:col-span-5 surface-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                  Detalle del día
                </div>
                <h3 className="text-base font-extrabold text-slate-900 mt-0.5">
                  {formatSpanishDate(selectedDate)}
                </h3>
              </div>
              {selectedSessions.length > 0 && (
                <div className="rounded-full bg-[#F8F7F4] border border-slate-900/6 px-3 py-1 text-xs font-extrabold text-slate-900 tabular-nums">
                  {formatKm(
                    selectedSessions.reduce((sum, s) => sum + s.distanceM, 0) / 1000,
                    "auto",
                  )}{" "}
                  km
                </div>
              )}
            </div>

            {selectedSessions.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700">Sin sesiones este día</p>
                <p className="text-xs text-slate-500">
                  Pulsa «Registrar sesión» para sumar kilómetros a tu línea roja.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {selectedSessions.map((session) => {
                  const isRun = session.activityType === "run";
                  return (
                    <div
                      key={session.id}
                      className="rounded-2xl border border-slate-900/8 bg-[#F8F7F4] p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isRun
                                ? "bg-red-100/80 text-red-700"
                                : "bg-teal-100/80 text-teal-800"
                            }`}
                          >
                            {isRun ? (
                              <Zap className="w-4.5 h-4.5" />
                            ) : (
                              <Footprints className="w-4.5 h-4.5" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-base font-extrabold text-slate-900 tabular-nums">
                              {formatKm(session.distanceKm, "exact")} km
                            </div>
                            <div className="text-xs text-slate-500">
                              {isRun ? "Correr" : "Andar"}
                              {session.legDestinationShortName
                                ? ` · Hacia ${session.legDestinationShortName}`
                                : " · Pendiente de destino"}
                            </div>
                          </div>
                        </div>

                        {session.locked ? (
                          <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-amber-100/80 border border-amber-300/60 px-2.5 py-1 text-[10px] font-bold text-amber-900">
                            <Lock className="w-3 h-3" />
                            Tramo completado
                          </span>
                        ) : (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onEditSession(session)}
                              aria-label="Editar sesión"
                              className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-950 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteSession(session)}
                              aria-label="Eliminar sesión"
                              className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-red-600 hover:border-red-200 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      {session.note && (
                        <p className="text-xs text-slate-600 bg-white rounded-xl px-3 py-2 border border-slate-900/5 leading-relaxed">
                          {session.note}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
