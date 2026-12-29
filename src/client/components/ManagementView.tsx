import { useState } from "react";
import {
  AlertTriangle,
  Download,
  Flag,
  Footprints,
  Loader2,
  Lock,
  Pencil,
  RotateCcw,
  Route,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  formatKm,
  formatOriginShort,
  formatPercent,
  formatSpanishDate,
  RESET_CONFIRMATION_WORD,
} from "../../shared/constants";
import type { AppStateResponse, SessionDto } from "../../shared/types";
import { ApiError, downloadBackupJson, resetJourneyApi } from "../lib/api";

interface ManagementViewProps {
  state: AppStateResponse;
  onChooseDestination: () => void;
  onChangeDestination: () => void;
  onDeleteActiveLeg: () => void;
  onEditSession: (session: SessionDto) => void;
  onDeleteSession: (session: SessionDto) => void;
  onResetComplete: (freshState: AppStateResponse) => void;
  onNotify: (message: string, tone: "success" | "error" | "info") => void;
}

export function ManagementView({
  state,
  onChooseDestination,
  onChangeDestination,
  onDeleteActiveLeg,
  onEditSession,
  onDeleteSession,
  onResetComplete,
  onNotify,
}: ManagementViewProps) {
  const { activeLeg, pendingSessions, journey, stats } = state;
  const editableSessions = activeLeg ? activeLeg.sessions : pendingSessions;

  const [exporting, setExporting] = useState(false);
  const [resetModalStep, setResetModalStep] = useState<0 | 1 | 2>(0);
  const [confirmWord, setConfirmWord] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  async function handleExport() {
    setExporting(true);
    try {
      const filename = await downloadBackupJson();
      onNotify(`Copia de seguridad descargada (${filename})`, "success");
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : "No se pudo descargar la copia de seguridad.",
        "error",
      );
    } finally {
      setExporting(false);
    }
  }

  async function handleConfirmReset() {
    if (confirmWord !== RESET_CONFIRMATION_WORD) return;
    setResetting(true);
    setResetError(null);
    try {
      const freshState = await resetJourneyApi();
      setResetModalStep(0);
      setConfirmWord("");
      onResetComplete(freshState);
    } catch (err) {
      setResetError(
        err instanceof ApiError ? err.message : "No se pudo completar el reinicio total.",
      );
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F8F7F4] px-4 sm:px-8 lg:px-10 pt-6 pb-28 lg:pb-10">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <p className="font-mono-tech text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            Configuración y control
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-[-0.03em] mt-1">
            Gestión del recorrido
          </h1>
        </div>

        {/* Block 1: Editable Active Leg */}
        <section className="surface-card rounded-3xl p-5 sm:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 tracking-[-0.02em] flex items-center gap-2">
                <Route className="w-5 h-5 text-red-600" />
                Tramo en curso
              </h2>
              <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                Los tramos completados no aparecen aquí porque son definitivos e inmutables.
              </p>
            </div>
            {activeLeg && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onChangeDestination}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
                >
                  Cambiar destino
                </button>
                <button
                  type="button"
                  onClick={onDeleteActiveLeg}
                  className="h-10 px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-red-700 transition-colors cursor-pointer"
                >
                  Eliminar destino actual
                </button>
              </div>
            )}
          </div>

          {activeLeg ? (
            <div className="rounded-2xl bg-[#F8F7F4] border border-slate-900/6 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className="font-mono-tech text-[10px] font-bold uppercase tracking-[0.1em] text-red-600">
                    Etapa #{activeLeg.orderIndex}
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">
                    {formatOriginShort(activeLeg.originName)} → {activeLeg.destinationShortName}
                  </h3>
                </div>
                <span className="text-sm font-extrabold text-red-600 tabular-nums">
                  {formatPercent(activeLeg.percent)} %
                </span>
              </div>

              <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full bg-red-600"
                  style={{ width: `${Math.min(100, activeLeg.percent)}%` }}
                />
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-600 tabular-nums">
                <span>
                  Avance: <strong className="text-slate-900">{formatKm(activeLeg.progressKm)} km</strong>
                </span>
                <span>
                  Distancia total: <strong className="text-slate-900">{formatKm(activeLeg.distanceKm)} km</strong>
                </span>
                {activeLeg.carryoverInM > 0 && (
                  <span>
                    Sobrante aplicado:{" "}
                    <strong className="text-amber-700">+{formatKm(activeLeg.carryoverInKm, "auto")} km</strong>
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#F8F7F4] border border-dashed border-slate-300 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  No hay ningún destino fijado ahora mismo
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Origen actual: <strong>{journey.currentOriginName}</strong>
                  {stats.unassignedAvailableM > 0 &&
                    ` · ${formatKm(stats.unassignedAvailableKm, "auto")} km acumulados listos para el siguiente tramo`}
                </div>
              </div>
              <button
                type="button"
                onClick={onChooseDestination}
                className="h-11 px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shrink-0 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                Elegir destino
              </button>
            </div>
          )}

          {/* Editable sessions list */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-slate-500">
              {activeLeg
                ? `Sesiones de este tramo (${editableSessions.length})`
                : `Sesiones pendientes (${editableSessions.length})`}
            </h3>
            {editableSessions.length === 0 ? (
              <p className="text-xs text-slate-400">
                No hay sesiones editables en este momento.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-900/8 overflow-hidden bg-white">
                {editableSessions.map((s) => {
                  const isRun = s.activityType === "run";
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#F8F7F4]/70 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            isRun ? "bg-red-50 text-red-600" : "bg-teal-50 text-teal-700"
                          }`}
                        >
                          {isRun ? (
                            <Zap className="w-4 h-4" />
                          ) : (
                            <Footprints className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 tabular-nums">
                            {formatKm(s.distanceKm, "exact")} km{" "}
                            <span className="font-normal text-slate-400">·</span>{" "}
                            <span className="text-xs font-medium text-slate-500">
                              {formatSpanishDate(s.sessionDate)}
                            </span>
                          </div>
                          {s.note && (
                            <div className="text-xs text-slate-500 truncate">{s.note}</div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onEditSession(s)}
                          aria-label="Editar sesión"
                          className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-950 flex items-center justify-center cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSession(s)}
                          aria-label="Eliminar sesión"
                          className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-200 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Block 2: Backup */}
        <section className="surface-card rounded-3xl p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5.5 h-5.5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Copia de seguridad</h2>
              <p className="text-xs text-slate-500 mt-1 max-w-md leading-relaxed">
                Descarga en cualquier momento un archivo JSON con tu estado, todos los tramos,
                rutas simplificadas y sesiones.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shrink-0 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            {exporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            Descargar copia de seguridad (JSON)
          </button>
        </section>

        {/* Block 3: Danger Zone */}
        <section className="rounded-3xl border border-red-200 bg-red-50/40 p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5.5 h-5.5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-red-900">
                Zona de peligro — Reinicio total
              </h2>
              <p className="text-xs text-red-800/80 mt-1 max-w-md leading-relaxed">
                Borra todas las sesiones, tramos, trofeos y sobrantes para volver a Calle Mario
                Benedetti, 9 (Illescas) y 0 km. No afecta a tu inicio de sesión con Google.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmWord("");
              setResetError(null);
              setResetModalStep(1);
            }}
            className="h-11 px-5 rounded-xl border border-red-300 bg-white hover:bg-red-600 hover:text-white hover:border-red-600 text-red-700 text-sm font-bold shrink-0 transition-colors cursor-pointer"
          >
            Reiniciar recorrido
          </button>
        </section>
      </div>

      {/* Two-step Reset Modal */}
      {resetModalStep > 0 && (
        <div
          className="fixed inset-0 z-[1150] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-xs animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !resetting) setResetModalStep(0);
          }}
        >
          <div className="w-full max-w-md rounded-3xl bg-white border border-red-200 p-6 shadow-2xl animate-modal-in space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono-tech text-[10px] font-bold uppercase tracking-[0.1em] text-red-600">
                    Paso {resetModalStep} de 2
                  </div>
                  <h2
                    id="reset-modal-title"
                    className="text-lg font-extrabold text-slate-900 tracking-[-0.02em]"
                  >
                    Reiniciar recorrido
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetModalStep(0)}
                disabled={resetting}
                aria-label="Cerrar"
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {resetModalStep === 1 ? (
              <>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Esta acción es <strong className="text-red-700">irreversible</strong>. Se
                  eliminarán todas las sesiones, todos los tramos (incluidos los completados y sus
                  trofeos) y cualquier kilómetro sobrante. La aplicación volverá a{" "}
                  <strong>Calle Mario Benedetti, 9, Illescas</strong> con <strong>0 km</strong>.
                </p>

                <button
                  type="button"
                  onClick={() => void handleExport()}
                  disabled={exporting}
                  className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-[#F8F7F4] hover:bg-slate-100 text-sm font-bold text-slate-900 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {exporting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  Descargar copia de seguridad primero
                </button>

                <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setResetModalStep(0)}
                    className="flex-1 h-11 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetModalStep(2)}
                    className="flex-1 h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold cursor-pointer"
                  >
                    Continuar
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-3">
                  <label
                    htmlFor="reset-confirm-input"
                    className="block text-sm text-slate-700 leading-relaxed"
                  >
                    Para confirmar el borrado definitivo, escribe exactamente{" "}
                    <strong className="font-mono-tech text-red-700 bg-red-50 px-1.5 py-0.5 rounded">
                      {RESET_CONFIRMATION_WORD}
                    </strong>{" "}
                    en el campo inferior:
                  </label>
                  <input
                    id="reset-confirm-input"
                    type="text"
                    autoComplete="off"
                    value={confirmWord}
                    onChange={(e) => setConfirmWord(e.target.value)}
                    placeholder={RESET_CONFIRMATION_WORD}
                    className="w-full h-12 rounded-xl border border-slate-300 px-4 font-mono-tech text-sm font-bold tracking-wider uppercase text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/20 focus:outline-none"
                  />
                </div>

                {resetError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                    {resetError}
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setResetModalStep(1)}
                    disabled={resetting}
                    className="flex-1 h-11 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmReset()}
                    disabled={confirmWord !== RESET_CONFIRMATION_WORD || resetting}
                    className="flex-1 h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {resetting && <Loader2 className="w-4 h-4 animate-spin" />}
                    Confirmar reinicio total
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
