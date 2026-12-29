import { useEffect, useRef, useState } from "react";
import { AlertCircle, Compass, Loader2, MapPin, RefreshCw, Search, X } from "lucide-react";
import { formatKm } from "../../shared/constants";
import type {
  AppStateResponse,
  AutoCompleteRequiredResponse,
  CelebrationPayload,
  PlaceSearchResult,
} from "../../shared/types";
import {
  ApiError,
  changeCurrentDestinationApi,
  isAutoCompleteConflict,
  searchPlacesApi,
  setCurrentDestinationApi,
} from "../lib/api";

interface DestinationModalProps {
  open: boolean;
  mode: "create" | "change";
  currentOriginLabel: string;
  availableKm: number;
  onClose: () => void;
  onSaved: (payload: {
    state: AppStateResponse;
    message: string;
    celebration?: CelebrationPayload;
  }) => void;
}

export function DestinationModal({
  open,
  mode,
  currentOriginLabel,
  availableKm,
  onClose,
  onSaved,
}: DestinationModalProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [selectedPlace, setSelectedPlace] = useState<PlaceSearchResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmPayload, setConfirmPayload] = useState<AutoCompleteRequiredResponse | null>(null);

  const debounceRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setSearchError(null);
    setHasSearched(false);
    setSelectedPlace(null);
    setSaveError(null);
    setConfirmPayload(null);
    setTimeout(() => inputRef.current?.focus(), 80);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  async function runSearch(raw: string) {
    const trimmed = raw.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setHasSearched(false);
      setSearchError(null);
      return;
    }

    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const items = await searchPlacesApi(trimmed);
      setResults(items);
    } catch (err) {
      setSearchError(
        err instanceof ApiError
          ? err.message
          : "No se pudo buscar el destino en este momento.",
      );
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    setSaveError(null);
    setConfirmPayload(null);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void runSearch(value);
    }, 500);
  }

  async function commitDestination(place: PlaceSearchResult, confirmAutoComplete = false) {
    setSelectedPlace(place);
    setSaveError(null);
    setSaving(true);
    try {
      const payload = {
        destinationName: place.displayName,
        destinationShortName: place.shortName,
        lat: place.lat,
        lng: place.lng,
        confirmAutoComplete,
      };
      const res =
        mode === "change"
          ? await changeCurrentDestinationApi(payload)
          : await setCurrentDestinationApi(payload);

      onSaved({
        state: res.state,
        message: res.completedNow
          ? `¡Has alcanzado ${place.shortName}!`
          : mode === "change"
            ? `Destino actualizado a ${place.shortName}`
            : `Nuevo destino fijado: ${place.shortName}`,
        celebration: res.celebration,
      });
      onClose();
    } catch (err) {
      if (isAutoCompleteConflict(err)) {
        setConfirmPayload(err.payload);
      } else if (err instanceof ApiError) {
        setSaveError(err.message);
      } else {
        setSaveError("No se pudo calcular la ruta por carretera. Inténtalo de nuevo.");
      }
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1120] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/45 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="destination-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white border border-slate-900/10 shadow-2xl overflow-hidden animate-sheet-in sm:animate-modal-in max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between px-6 pt-5 pb-4 border-b border-slate-100">
          <div>
            <h2
              id="destination-modal-title"
              className="text-xl font-extrabold text-slate-900 tracking-[-0.025em]"
            >
              {mode === "change" ? "Cambiar destino en curso" : "Elegir siguiente destino"}
            </h2>
            <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-red-600 shrink-0" />
              <span className="truncate">
                Salida desde <strong className="text-slate-700">{currentOriginLabel}</strong>
                {availableKm > 0 && ` · +${formatKm(availableKm, "auto")} km previos`}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar selector"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto space-y-4">
          {confirmPayload && selectedPlace ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950 leading-relaxed">
                <div className="font-bold text-base">Auto-completado inmediato</div>
                <p className="mt-1.5 text-amber-900/90">{confirmPayload.error}</p>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-white/80 p-2.5 border border-amber-200/70">
                    <div className="text-[10px] font-bold uppercase text-amber-700">Avance</div>
                    <div className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                      {formatKm(confirmPayload.currentProgressKm, "auto")} km
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/80 p-2.5 border border-amber-200/70">
                    <div className="text-[10px] font-bold uppercase text-amber-700">Ruta</div>
                    <div className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                      {formatKm(confirmPayload.newDistanceKm, "auto")} km
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/80 p-2.5 border border-amber-200/70">
                    <div className="text-[10px] font-bold uppercase text-amber-700">Sobrante</div>
                    <div className="text-sm font-extrabold text-red-600 tabular-nums mt-0.5">
                      +{formatKm(confirmPayload.surplusKm, "auto")} km
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => setConfirmPayload(null)}
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Elegir otro destino
                </button>
                <button
                  type="button"
                  onClick={() => void commitDestination(selectedPlace, true)}
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl bg-red-600 hover:bg-red-700 text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirmar y completar
                </button>
              </div>
            </div>
          ) : (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (debounceRef.current) window.clearTimeout(debounceRef.current);
                  void runSearch(query);
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-4.5 h-4.5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={inputRef}
                    type="search"
                    placeholder="Buscar ciudad o pueblo (ej. Zaragoza, Toledo…)"
                    value={query}
                    onChange={(e) => handleQueryChange(e.target.value)}
                    className="w-full h-12 rounded-2xl border border-slate-200 bg-[#F8F7F4] pl-11 pr-4 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none transition-all"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || query.trim().length < 2}
                  className="h-12 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {searching ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : "Buscar"}
                </button>
              </form>

              {saving && (
                <div className="rounded-2xl bg-[#F8F7F4] border border-slate-900/6 px-4 py-4 flex items-center gap-3 text-sm text-slate-700">
                  <Loader2 className="w-5 h-5 text-red-600 animate-spin shrink-0" />
                  <span>
                    Calculando ruta real por carretera hacia{" "}
                    <strong>{selectedPlace?.shortName}</strong>…
                  </span>
                </div>
              )}

              {saveError && (
                <div className="rounded-2xl bg-red-50 border border-red-200 p-4 space-y-3">
                  <div className="flex items-start gap-2.5 text-sm text-red-800 leading-relaxed">
                    <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
                    <span>{saveError}</span>
                  </div>
                  {selectedPlace && (
                    <button
                      type="button"
                      onClick={() => void commitDestination(selectedPlace, false)}
                      disabled={saving}
                      className="h-10 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reintentar cálculo
                    </button>
                  )}
                </div>
              )}

              {searchError && (
                <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-start gap-2.5 text-sm text-red-800">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
                  <div className="flex-1">
                    <p>{searchError}</p>
                    <button
                      type="button"
                      onClick={() => void runSearch(query)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-bold underline cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reintentar búsqueda
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                {results.map((place, idx) => (
                  <button
                    key={`${place.lat}-${place.lng}-${idx}`}
                    type="button"
                    disabled={saving}
                    onClick={() => void commitDestination(place, false)}
                    className="w-full text-left rounded-2xl border border-slate-900/8 bg-white hover:bg-[#F8F7F4] hover:border-slate-900/20 px-4 py-3.5 transition-all flex items-start gap-3 cursor-pointer disabled:opacity-50"
                  >
                    <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0 mt-0.5">
                      <MapPin className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {place.shortName}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                        {place.subtitle}
                      </div>
                    </div>
                  </button>
                ))}

                {hasSearched && !searching && !searchError && results.length === 0 && (
                  <div className="py-8 text-center text-sm text-slate-500">
                    No se encontraron resultados para «{query}». Prueba con el nombre de una ciudad o añade la provincia o país.
                  </div>
                )}

                {!hasSearched && !searching && (
                  <div className="py-6 text-center text-xs text-slate-400 leading-relaxed">
                    Escribe cualquier lugar del mundo conectado por carretera o ferry (por ejemplo:
                    <em> Toledo, Zaragoza, París, Lisboa…</em>).
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
