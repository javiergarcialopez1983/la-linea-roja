import { RESET_CONFIRMATION_WORD, RESET_HEADER_NAME, RESET_HEADER_VALUE } from "../../shared/constants";
import type {
  ActivityType,
  ApiErrorResponse,
  AppStateResponse,
  AutoCompleteRequiredResponse,
  CelebrationPayload,
  PlaceSearchResult,
  SessionDto,
  SessionsListResponse,
} from "../../shared/types";

const STATE_CACHE_KEY = "la-linea-roja:last-state:v1";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload?: unknown;

  constructor(message: string, status: number, code?: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function saveCachedState(state: AppStateResponse): void {
  try {
    localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCachedState(): AppStateResponse | null {
  try {
    const raw = localStorage.getItem(STATE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AppStateResponse;
  } catch {
    return null;
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiError(
      "Sin conexión a internet. Conéctate para guardar o actualizar datos.",
      0,
      "OFFLINE",
    );
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(
      "No se pudo conectar con el servidor. Comprueba tu conexión a internet.",
      0,
      "NETWORK_ERROR",
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    if (!response.ok) {
      throw new ApiError(
        response.status === 401 || response.status === 403
          ? "Tu sesión ha caducado o no está autorizada. Recarga la página."
          : `Error del servidor (HTTP ${response.status}).`,
        response.status,
      );
    }
    throw new ApiError("Respuesta inesperada del servidor.", response.status);
  }

  const data = (await response.json()) as unknown;
  if (!response.ok) {
    const err = data as ApiErrorResponse;
    throw new ApiError(
      err.error || `Error en la solicitud (HTTP ${response.status}).`,
      response.status,
      err.code,
      data,
    );
  }

  return data as T;
}

export async function fetchAppState(): Promise<AppStateResponse> {
  const state = await requestJson<AppStateResponse>("/api/state");
  saveCachedState(state);
  return state;
}

export async function searchPlacesApi(query: string): Promise<PlaceSearchResult[]> {
  const params = new URLSearchParams({ q: query });
  const res = await requestJson<{ results: PlaceSearchResult[] }>(`/api/places/search?${params.toString()}`);
  return res.results;
}

export interface SetDestinationInput {
  destinationName: string;
  destinationShortName: string;
  lat: number;
  lng: number;
  confirmAutoComplete?: boolean;
}

export interface LegMutationResponse {
  state: AppStateResponse;
  completedNow: boolean;
  celebration?: CelebrationPayload;
}

export async function setCurrentDestinationApi(input: SetDestinationInput): Promise<LegMutationResponse> {
  const res = await requestJson<LegMutationResponse>("/api/legs/current", {
    method: "POST",
    body: JSON.stringify(input),
  });
  saveCachedState(res.state);
  return res;
}

export async function changeCurrentDestinationApi(input: SetDestinationInput): Promise<LegMutationResponse> {
  const res = await requestJson<LegMutationResponse>("/api/legs/current", {
    method: "PUT",
    body: JSON.stringify(input),
  });
  saveCachedState(res.state);
  return res;
}

export async function deleteCurrentDestinationApi(): Promise<AppStateResponse> {
  const res = await requestJson<{ state: AppStateResponse }>("/api/legs/current", {
    method: "DELETE",
  });
  saveCachedState(res.state);
  return res.state;
}

export async function fetchSessionsByMonth(month: string): Promise<SessionsListResponse> {
  const params = new URLSearchParams({ month });
  return requestJson<SessionsListResponse>(`/api/sessions?${params.toString()}`);
}

export interface SessionInput {
  sessionDate: string;
  distanceKm: string | number;
  activityType: ActivityType;
  note?: string | null;
  confirmAutoComplete?: boolean;
}

export interface SessionMutationResponse {
  session: SessionDto;
  state: AppStateResponse;
  celebration?: CelebrationPayload;
}

export async function createSessionApi(input: SessionInput): Promise<SessionMutationResponse> {
  const res = await requestJson<SessionMutationResponse>("/api/sessions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  saveCachedState(res.state);
  return res;
}

export async function updateSessionApi(id: number, input: SessionInput): Promise<SessionMutationResponse> {
  const res = await requestJson<SessionMutationResponse>(`/api/sessions/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
  saveCachedState(res.state);
  return res;
}

export async function deleteSessionApi(id: number): Promise<AppStateResponse> {
  const res = await requestJson<{ state: AppStateResponse }>(`/api/sessions/${id}`, {
    method: "DELETE",
  });
  saveCachedState(res.state);
  return res.state;
}

export async function downloadBackupJson(): Promise<string> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiError("Necesitas conexión a internet para descargar la copia de seguridad.", 0, "OFFLINE");
  }

  const response = await fetch("/api/export", {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new ApiError("No se pudo generar la copia de seguridad.", response.status);
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? `recorrido-virtual-backup.json`;
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  return filename;
}

export async function resetJourneyApi(): Promise<AppStateResponse> {
  const res = await requestJson<{ state: AppStateResponse }>("/api/reset", {
    method: "POST",
    headers: {
      [RESET_HEADER_NAME]: RESET_HEADER_VALUE,
    },
    body: JSON.stringify({ confirmation: RESET_CONFIRMATION_WORD }),
  });
  saveCachedState(res.state);
  return res.state;
}

export function isAutoCompleteConflict(err: unknown): err is ApiError & { payload: AutoCompleteRequiredResponse } {
  return (
    err instanceof ApiError &&
    err.status === 409 &&
    err.code === "AUTO_COMPLETE_CONFIRMATION_REQUIRED" &&
    typeof err.payload === "object" &&
    err.payload !== null
  );
}
