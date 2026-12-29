import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { formatOriginShort } from "../shared/constants";
import type {
  AppStateResponse,
  CelebrationPayload,
  LegDto,
  SessionDto,
} from "../shared/types";
import {
  ApiError,
  deleteCurrentDestinationApi,
  deleteSessionApi,
  fetchAppState,
  loadCachedState,
} from "./lib/api";
import { AppShell, type AppTab } from "./components/AppShell";
import { BrandMark } from "./components/BrandMark";
import { CalendarView } from "./components/CalendarView";
import { CelebrationModal } from "./components/CelebrationModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DestinationModal } from "./components/DestinationModal";
import { JourneyMap } from "./components/JourneyMap";
import { ManagementView } from "./components/ManagementView";
import { SessionModal } from "./components/SessionModal";
import { ToastContainer, type ToastItem } from "./components/Toast";
import { TrophiesView } from "./components/TrophiesView";
import { TrophyModal } from "./components/TrophyModal";

export function App() {
  const [state, setState] = useState<AppStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offline, setOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  const [activeTab, setActiveTab] = useState<AppTab>("map");
  const [calendarRefreshToken, setCalendarRefreshToken] = useState(0);

  // Modals & transient state
  const [selectedTrophy, setSelectedTrophy] = useState<LegDto | null>(null);
  const [focusLeg, setFocusLeg] = useState<LegDto | null>(null);
  const [celebration, setCelebration] = useState<CelebrationPayload | null>(null);

  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<SessionDto | null>(null);

  const [destModalOpen, setDestModalOpen] = useState(false);
  const [destModalMode, setDestModalMode] = useState<"create" | "change">("create");

  const [sessionToDelete, setSessionToDelete] = useState<SessionDto | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);

  const [confirmDeleteLeg, setConfirmDeleteLeg] = useState(false);
  const [deletingLeg, setDeletingLeg] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: ToastItem["tone"] = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const loadState = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchAppState();
      setState(next);
    } catch (err) {
      const cached = loadCachedState();
      if (cached) {
        setState(cached);
        notify("Mostrando los últimos datos guardados en este dispositivo.", "info");
      } else {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "No se pudo cargar tu recorrido virtual.",
        );
      }
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    const handleOnline = () => {
      setOffline(false);
      notify("Conexión recuperada", "success");
      void loadState();
    };
    const handleOffline = () => setOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [loadState, notify]);

  const handleOpenNewSession = useCallback(() => {
    setEditingSession(null);
    setSessionModalOpen(true);
  }, []);

  const handleOpenCreateDestination = useCallback(() => {
    setDestModalMode("create");
    setDestModalOpen(true);
  }, []);

  const handleOpenChangeDestination = useCallback(() => {
    setDestModalMode("change");
    setDestModalOpen(true);
  }, []);

  const handleConfirmDeleteSession = useCallback(async () => {
    if (!sessionToDelete) return;
    setDeletingSession(true);
    try {
      const next = await deleteSessionApi(sessionToDelete.id);
      setState(next);
      setCalendarRefreshToken((t) => t + 1);
      setSessionToDelete(null);
      notify("Sesión eliminada", "success");
    } catch (err) {
      notify(
        err instanceof ApiError ? err.message : "No se pudo eliminar la sesión.",
        "error",
      );
    } finally {
      setDeletingSession(false);
    }
  }, [sessionToDelete, notify]);

  const handleConfirmDeleteLeg = useCallback(async () => {
    setDeletingLeg(true);
    try {
      const next = await deleteCurrentDestinationApi();
      setState(next);
      setCalendarRefreshToken((t) => t + 1);
      setConfirmDeleteLeg(false);
      notify("Destino eliminado. Tus kilómetros y sesiones siguen guardados.", "success");
    } catch (err) {
      notify(
        err instanceof ApiError ? err.message : "No se pudo eliminar el destino actual.",
        "error",
      );
    } finally {
      setDeletingLeg(false);
    }
  }, [notify]);

  // Initial loading / error screens
  if (loading && !state) {
    return (
      <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-[#F8F7F4] p-6 gap-5">
        <BrandMark />
        <div className="w-40 h-1 rounded-full bg-slate-200 overflow-hidden">
          <div className="h-full w-1/2 bg-red-600 rounded-full animate-pulse" />
        </div>
        <p className="text-xs font-medium text-slate-500">Cargando tu recorrido…</p>
      </div>
    );
  }

  if (loadError && !state) {
    return (
      <div className="h-[100dvh] w-full flex items-center justify-center bg-[#F8F7F4] p-6">
        <div className="w-full max-w-md surface-card rounded-3xl p-7 text-center space-y-5">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">
              No se pudo iniciar la aplicación
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadState()}
            className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (!state) return null;

  const currentOriginShort = state.activeLeg
    ? formatOriginShort(state.activeLeg.originName)
    : formatOriginShort(state.journey.currentOriginName);

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        state={state}
        offline={offline}
        onOpenNewSession={handleOpenNewSession}
        onChooseDestination={handleOpenCreateDestination}
      >
        {activeTab === "map" && (
          <JourneyMap
            state={state}
            focusLeg={focusLeg}
            onFocusHandled={() => setFocusLeg(null)}
            onSelectTrophy={(leg) => setSelectedTrophy(leg)}
            onChooseDestination={handleOpenCreateDestination}
            onOpenNewSession={handleOpenNewSession}
          />
        )}

        {activeTab === "calendar" && (
          <CalendarView
            state={state}
            refreshToken={calendarRefreshToken}
            onNewSession={handleOpenNewSession}
            onEditSession={(s) => {
              setEditingSession(s);
              setSessionModalOpen(true);
            }}
            onDeleteSession={(s) => setSessionToDelete(s)}
          />
        )}

        {activeTab === "trophies" && (
          <TrophiesView
            state={state}
            onSelectTrophy={(leg) => setSelectedTrophy(leg)}
            onChooseDestination={handleOpenCreateDestination}
          />
        )}

        {activeTab === "manage" && (
          <ManagementView
            state={state}
            onChooseDestination={handleOpenCreateDestination}
            onChangeDestination={handleOpenChangeDestination}
            onDeleteActiveLeg={() => setConfirmDeleteLeg(true)}
            onEditSession={(s) => {
              setEditingSession(s);
              setSessionModalOpen(true);
            }}
            onDeleteSession={(s) => setSessionToDelete(s)}
            onResetComplete={(freshState) => {
              setState(freshState);
              setCalendarRefreshToken((t) => t + 1);
              setActiveTab("map");
              notify("Recorrido reiniciado a Illescas (0 km).", "success");
            }}
            onNotify={notify}
          />
        )}
      </AppShell>

      {/* Modals */}
      <TrophyModal
        leg={selectedTrophy}
        onClose={() => setSelectedTrophy(null)}
        onFocusOnMap={(leg) => {
          setSelectedTrophy(null);
          setActiveTab("map");
          setFocusLeg(leg);
        }}
      />

      <CelebrationModal
        celebration={celebration}
        onClose={() => setCelebration(null)}
        onChooseNextDestination={() => {
          setCelebration(null);
          handleOpenCreateDestination();
        }}
      />

      <SessionModal
        open={sessionModalOpen}
        editingSession={editingSession}
        activeLeg={state.activeLeg}
        onClose={() => {
          setSessionModalOpen(false);
          setEditingSession(null);
        }}
        onSaved={({ state: nextState, message, celebration: nextCelebration }) => {
          setState(nextState);
          setCalendarRefreshToken((t) => t + 1);
          notify(message, "success");
          if (nextCelebration) {
            setCelebration(nextCelebration);
          }
        }}
      />

      <DestinationModal
        open={destModalOpen}
        mode={destModalMode}
        currentOriginLabel={currentOriginShort}
        availableKm={
          destModalMode === "change" && state.activeLeg
            ? state.activeLeg.progressKm
            : state.stats.unassignedAvailableKm
        }
        onClose={() => setDestModalOpen(false)}
        onSaved={({ state: nextState, message, celebration: nextCelebration }) => {
          setState(nextState);
          setCalendarRefreshToken((t) => t + 1);
          setActiveTab("map");
          notify(message, "success");
          if (nextCelebration) {
            setCelebration(nextCelebration);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(sessionToDelete)}
        title="Eliminar sesión"
        description={
          sessionToDelete
            ? `¿Seguro que quieres eliminar la sesión de ${sessionToDelete.distanceKm.toFixed(1).replace(".", ",")} km? El progreso del tramo actual se recalculará automáticamente.`
            : ""
        }
        confirmLabel="Eliminar sesión"
        destructive
        loading={deletingSession}
        onConfirm={() => void handleConfirmDeleteSession()}
        onCancel={() => setSessionToDelete(null)}
      />

      <ConfirmDialog
        open={confirmDeleteLeg}
        title="Eliminar destino actual"
        description="Se quitará el destino en curso, pero no perderás ningún kilómetro ni ninguna sesión: quedarán pendientes desde el mismo punto de origen para cuando elijas un nuevo destino."
        confirmLabel="Eliminar destino"
        destructive
        loading={deletingLeg}
        onConfirm={() => void handleConfirmDeleteLeg()}
        onCancel={() => setConfirmDeleteLeg(false)}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
