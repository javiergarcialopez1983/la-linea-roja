import type { ReactNode } from "react";
import { CalendarDays, Map, Plus, Settings2, Trophy, WifiOff } from "lucide-react";
import { formatKm, formatOriginShort, formatPercent } from "../../shared/constants";
import type { AppStateResponse } from "../../shared/types";
import { BrandMark } from "./BrandMark";

export type AppTab = "map" | "calendar" | "trophies" | "manage";

interface AppShellProps {
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  state: AppStateResponse | null;
  offline: boolean;
  onOpenNewSession: () => void;
  onChooseDestination: () => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof Map }> = [
  { id: "map", label: "Mapa", icon: Map },
  { id: "calendar", label: "Calendario", icon: CalendarDays },
  { id: "trophies", label: "Trofeos", icon: Trophy },
  { id: "manage", label: "Gestión", icon: Settings2 },
];

export function AppShell({
  activeTab,
  onChangeTab,
  state,
  offline,
  onOpenNewSession,
  onChooseDestination,
  children,
}: AppShellProps) {
  const activeLeg = state?.activeLeg ?? null;
  const stats = state?.stats;
  const journey = state?.journey;

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#F8F7F4] overflow-hidden">
      {/* Offline Banner */}
      {offline && (
        <div
          role="status"
          className="shrink-0 z-[1050] bg-amber-950 text-amber-50 px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2"
        >
          <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span>Sin conexión a internet. Algunas acciones requieren conexión.</span>
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        {/* Desktop Editorial Sidebar */}
        <aside className="hidden lg:flex w-[328px] xl:w-[348px] shrink-0 flex-col bg-white border-r border-slate-900/8 px-5 py-6 justify-between overflow-y-auto">
          <div className="space-y-6">
            <div className="px-1">
              <BrandMark />
            </div>

            <button
              type="button"
              onClick={onOpenNewSession}
              className="w-full h-12 rounded-2xl bg-red-600 hover:bg-red-700 active:scale-[0.99] text-white text-sm font-bold shadow-lg shadow-red-600/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Plus className="w-4.5 h-4.5" strokeWidth={2.6} />
              Registrar sesión
            </button>

            <nav aria-label="Navegación principal" className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeTab(item.id)}
                    className={`w-full h-11 px-3.5 rounded-xl flex items-center justify-between text-sm font-semibold transition-all cursor-pointer ${
                      isActive
                        ? "bg-slate-900 text-white shadow-sm"
                        : "text-slate-600 hover:text-slate-950 hover:bg-[#F8F7F4]"
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4.5 h-4.5" />
                      {item.label}
                    </span>
                    {item.id === "trophies" && stats && stats.completedCount > 0 && (
                      <span
                        className={`text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-full ${
                          isActive
                            ? "bg-amber-400/25 text-amber-300"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {stats.completedCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Sidebar Compact Route Summary */}
            {state && (
              <div className="rounded-2xl bg-[#F8F7F4] border border-slate-900/6 p-4 space-y-3">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                  <span>Estado actual</span>
                  <span className="font-mono-tech text-slate-600 tabular-nums">
                    {formatKm(stats!.totalKm)} km
                  </span>
                </div>

                {activeLeg ? (
                  <div className="space-y-2">
                    <div className="text-sm font-extrabold text-slate-900 truncate">
                      {formatOriginShort(activeLeg.originName)} → {activeLeg.destinationShortName}
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-red-600 transition-all duration-500"
                        style={{ width: `${Math.min(100, activeLeg.percent)}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-600 tabular-nums">
                      <span>{formatPercent(activeLeg.percent)} %</span>
                      <span>Faltan {formatKm(activeLeg.remainingKm)} km</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Sin destino activo. Estás en{" "}
                      <strong className="text-slate-900">
                        {formatOriginShort(journey!.currentOriginName)}
                      </strong>
                      .
                    </p>
                    <button
                      type="button"
                      onClick={onChooseDestination}
                      className="w-full h-9 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-xs font-bold text-red-700 transition-colors cursor-pointer"
                    >
                      Elegir destino
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-5 border-t border-slate-100 text-[11px] text-slate-400 leading-relaxed px-1">
            <div className="font-semibold text-slate-500">Origen fijo</div>
            <div className="mt-0.5 truncate">Calle Mario Benedetti, 9 · Illescas</div>
          </div>
        </aside>

        {/* Main View Area */}
        <main className="flex-1 min-w-0 min-h-0 relative">{children}</main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegación móvil"
        className="lg:hidden fixed bottom-0 inset-x-0 z-[520] bg-white/92 backdrop-blur-xl border-t border-slate-900/8 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-[68px] px-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl transition-colors cursor-pointer relative ${
                  isActive ? "text-red-600" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                <span className="relative">
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 2} />
                  {item.id === "trophies" && stats && stats.completedCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                      {stats.completedCount}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-bold tracking-[0.01em]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
