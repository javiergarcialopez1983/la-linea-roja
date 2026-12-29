import { useEffect, useState } from "react";
import { AlertCircle, Footprints, Loader2, X, Zap } from "lucide-react";
import { formatKm, MAX_NOTE_LENGTH, todayIsoDate } from "../../shared/constants";
import { parseKmToMeters } from "../../shared/progress";
import type {
  ActiveLegDto,
  ActivityType,
  AutoCompleteRequiredResponse,
  CelebrationPayload,
  SessionDto,
} from "../../shared/types";
import {
  ApiError,
  createSessionApi,
  isAutoCompleteConflict,
  updateSessionApi,
} from "../lib/api";

interface SessionModalProps {
  open: boolean;
  editingSession: SessionDto | null;
  activeLeg: ActiveLegDto | null;
  onClose: () => void;
  onSaved: (payload: {
    state: import("../../shared/types").AppStateResponse;
    message: string;
    celebration?: CelebrationPayload;
  }) => void;
}

export function SessionModal({
  open,
  editingSession,
  activeLeg,
  onClose,
  onSaved,
}: SessionModalProps) {
  const [sessionDate, setSessionDate] = useState(todayIsoDate());
  const [distanceInput, setDistanceInput] = useState("");
  const [activityType, setActivityType] = useState<ActivityType>("run");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<AutoCompleteRequiredResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingSession) {
      setSessionDate(editingSession.sessionDate);
      setDistanceInput(String(editingSession.distanceKm).replace(".", ","));
      setActivityType(editingSession.activityType);
      setNote(editingSession.note ?? "");
    } else {
      setSessionDate(todayIsoDate());
      setDistanceInput("");
      setActivityType("run");
      setNote("");
    }
    setError(null);
    setPendingConfirm(null);
  }, [open, editingSession]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  let previewMeters: number | null = null;
  if (distanceInput.trim()) {
    try {
      previewMeters = parseKmToMeters(distanceInput);
    } catch {
      previewMeters = null;
    }
  }

  const willCompleteLeg = (() => {
    if (!activeLeg || previewMeters === null) return false;
    if (editingSession && editingSession.legId === activeLeg.id) {
      const nextTotal = activeLeg.progressM - editingSession.distanceM + previewMeters;
      return nextTotal >= activeLeg.distanceM;
    }
    if (!editingSession) {
      return activeLeg.progressM + previewMeters >= activeLeg.distanceM;
    }
    return false;
  })();

  const projectedRemainingM = (() => {
    if (!activeLeg || previewMeters === null) return null;
    const base =
      editingSession && editingSession.legId === activeLeg.id
        ? activeLeg.progressM - editingSession.distanceM
        : editingSession
          ? activeLeg.progressM
          : activeLeg.progressM;
    return Math.max(0, activeLeg.distanceM - (base + previewMeters));
  })();

  async function handleSubmit(confirmAutoComplete = false) {
    setError(null);
    let meters: number;
    try {
      meters = parseKmToMeters(distanceInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Distancia no válida.");
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
      setError("Selecciona una fecha válida.");
      return;
    }

    setSubmitting(true);
    try {
      if (editingSession) {
        const res = await updateSessionApi(editingSession.id, {
          sessionDate,
          distanceKm: meters / 1000,
          activityType,
          note: note.trim() || null,
          confirmAutoComplete,
        });
        onSaved({
          state: res.state,
          message: `Sesión actualizada (${formatKm(meters / 1000, "exact")} km)`,
          celebration: res.celebration,
        });
      } else {
        const res = await createSessionApi({
          sessionDate,
          distanceKm: meters / 1000,
          activityType,
          note: note.trim() || null,
        });
        onSaved({
          state: res.state,
          message: `Sesión de ${formatKm(meters / 1000, "exact")} km guardada`,
          celebration: res.celebration,
        });
      }
      setPendingConfirm(null);
      onClose();
    } catch (err) {
      if (isAutoCompleteConflict(err)) {
        setPendingConfirm(err.payload);
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("No se pudo guardar la sesión. Inténtalo de nuevo.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1110] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/45 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white border border-slate-900/10 shadow-2xl overflow-hidden animate-sheet-in sm:animate-modal-in max-h-[92vh] flex flex-col">
        {/* Handle bar on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <span className="w-10 h-1 rounded-full bg-slate-200" />
        </div>

        <div className="flex items-center justify-between px-6 pt-4 pb-3 border-b border-slate-100">
          <div>
            <h2
              id="session-modal-title"
              className="text-xl font-extrabold text-slate-900 tracking-[-0.025em]"
            >
              {editingSession ? "Editar sesión" : "Registrar sesión"}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeLeg
                ? `Suma metros hacia ${activeLeg.destinationShortName}`
                : "Sin destino fijado: quedará guardada para tu próximo tramo"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Cerrar"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit(false);
          }}
          className="px-6 py-5 space-y-5 overflow-y-auto"
        >
          {pendingConfirm ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950 leading-relaxed">
                <p className="font-bold">¡Esta edición completaría «{pendingConfirm.destinationShortName}»!</p>
                <p className="mt-1.5 text-amber-900/90">{pendingConfirm.error}</p>
                {pendingConfirm.surplusKm > 0 && (
                  <p className="mt-2 font-semibold tabular-nums">
                    Sobrante que pasará al siguiente tramo: +{formatKm(pendingConfirm.surplusKm, "auto")} km.
                  </p>
                )}
              </div>
              <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  disabled={submitting}
                  className="flex-1 h-12 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Volver a editar
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmit(true)}
                  disabled={submitting}
                  className="flex-1 h-12 rounded-2xl bg-red-600 hover:bg-red-700 text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirmar y completar tramo
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Activity Type Selector */}
              <div>
                <span className="block text-xs font-bold uppercase tracking-[0.06em] text-slate-500 mb-2">
                  Tipo de actividad
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setActivityType("run")}
                    className={`h-14 rounded-2xl border-2 px-4 flex items-center justify-center gap-2.5 text-sm font-bold transition-all cursor-pointer ${
                      activityType === "run"
                        ? "border-red-600 bg-red-50 text-red-700 shadow-xs"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    <Zap className="w-5 h-5" />
                    Correr
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivityType("walk")}
                    className={`h-14 rounded-2xl border-2 px-4 flex items-center justify-center gap-2.5 text-sm font-bold transition-all cursor-pointer ${
                      activityType === "walk"
                        ? "border-teal-600 bg-teal-50 text-teal-800 shadow-xs"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    <Footprints className="w-5 h-5" />
                    Andar
                  </button>
                </div>
              </div>

              {/* Distance & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="session-distance"
                    className="block text-xs font-bold uppercase tracking-[0.06em] text-slate-500 mb-2"
                  >
                    Kilómetros
                  </label>
                  <div className="relative">
                    <input
                      id="session-distance"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="Ej. 8,5"
                      value={distanceInput}
                      onChange={(e) => setDistanceInput(e.target.value)}
                      autoFocus={!editingSession}
                      className="w-full h-13 rounded-2xl border border-slate-200 bg-[#F8F7F4] px-4 pr-12 text-lg font-bold text-slate-900 tabular-nums placeholder:text-slate-400 focus:bg-white focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none transition-all"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400 pointer-events-none">
                      km
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="session-date"
                    className="block text-xs font-bold uppercase tracking-[0.06em] text-slate-500 mb-2"
                  >
                    Fecha
                  </label>
                  <input
                    id="session-date"
                    type="date"
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                    className="w-full h-13 rounded-2xl border border-slate-200 bg-[#F8F7F4] px-4 text-sm font-semibold text-slate-900 focus:bg-white focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none transition-all"
                  />
                </div>
              </div>

              {/* Live Impact Preview */}
              {activeLeg && previewMeters !== null && (
                <div
                  className={`rounded-2xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
                    willCompleteLeg
                      ? "bg-amber-50 border border-amber-200 text-amber-900"
                      : "bg-[#F8F7F4] border border-slate-900/6 text-slate-600"
                  }`}
                >
                  {willCompleteLeg ? (
                    <span className="font-semibold">
                      🏆 Con esta sesión alcanzarás <strong>{activeLeg.destinationShortName}</strong>
                    </span>
                  ) : (
                    <span>
                      Tras guardar te quedarán{" "}
                      <strong className="text-slate-900 tabular-nums">
                        {formatKm((projectedRemainingM ?? 0) / 1000)} km
                      </strong>{" "}
                      para {activeLeg.destinationShortName}.
                    </span>
                  )}
                </div>
              )}

              {/* Optional Note */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label
                    htmlFor="session-note"
                    className="text-xs font-bold uppercase tracking-[0.06em] text-slate-500"
                  >
                    Nota (opcional)
                  </label>
                  <span className="text-[11px] font-mono-tech text-slate-400">
                    {note.length}/{MAX_NOTE_LENGTH}
                  </span>
                </div>
                <textarea
                  id="session-note"
                  rows={2}
                  maxLength={MAX_NOTE_LENGTH}
                  placeholder="Buenas sensaciones, paseo por el parque…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full rounded-2xl border border-slate-200 bg-[#F8F7F4] px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none transition-all resize-none"
                />
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                  <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="pt-1 flex gap-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="h-12 px-5 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 h-12 px-5 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-lg shadow-red-600/20 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-4.5 h-4.5 animate-spin" />}
                  {editingSession ? "Guardar cambios" : "Guardar sesión"}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
