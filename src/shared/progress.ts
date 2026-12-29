import { MAX_SESSION_DISTANCE_M } from "./constants";
import type { ActivityType, StatsDto } from "./types";

export type LatLngTuple = [number, number];

export interface ProgressSessionInput {
  id: number;
  sessionDate: string;
  distanceM: number;
  activityType: ActivityType;
  createdAt: string;
}

export interface LegCompletionEvaluation {
  completed: boolean;
  totalCandidateM: number;
  completedAt: string | null;
  completingSessionId: number | null;
  lockedSessionIds: number[];
  releasedSessionIds: number[];
  lockedSessionsSumM: number;
  carryoverOutM: number;
}

export interface PolylineInterpolation {
  lat: number;
  lng: number;
  ratio: number;
  completedPath: LatLngTuple[];
  remainingPath: LatLngTuple[];
  totalPolylineLengthM: number;
}

const EARTH_RADIUS_M = 6_371_000;

export function metersToKm(meters: number): number {
  return Math.round(meters) / 1000;
}

/**
 * Convierte kilómetros introducidos por el usuario (acepta coma o punto decimal)
 * a metros enteros exactos, validando > 0 y <= MAX_SESSION_DISTANCE_M.
 */
export function parseKmToMeters(raw: string | number): number {
  let normalized: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error("Introduce una distancia válida en kilómetros.");
    }
    normalized = String(raw);
  } else {
    normalized = raw.trim().replace(/\s+/g, "").replace(",", ".");
  }

  if (!normalized || !/^\d+(\.\d{1,3})?$/.test(normalized)) {
    throw new Error(
      "Introduce una distancia válida en kilómetros (máximo 3 decimales, por ejemplo 8,5).",
    );
  }

  const [intPart, decPart = ""] = normalized.split(".");
  const meters = Number(intPart) * 1000 + Number(decPart.padEnd(3, "0"));

  if (!Number.isSafeInteger(meters) || meters <= 0) {
    throw new Error("La distancia debe ser mayor que 0 km.");
  }

  if (meters > MAX_SESSION_DISTANCE_M) {
    throw new Error("La distancia máxima por sesión es de 500 km.");
  }

  return meters;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Decodifica una polilínea Google Encoded Polyline (precisión 1e-5, usada por OSRM).
 */
export function decodePolyline(encoded: string): LatLngTuple[] {
  const coordinates: LatLngTuple[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;

    do {
      if (index >= encoded.length) break;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    result = 0;
    shift = 0;

    do {
      if (index >= encoded.length) break;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coordinates.push([lat / 1e5, lng / 1e5]);
  }

  return coordinates;
}

/**
 * Codifica una lista de coordenadas [lat, lng] a Google Encoded Polyline (precisión 1e-5).
 */
export function encodePolyline(points: LatLngTuple[]): string {
  const encodeValue = (value: number): string => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    let out = "";
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
    return out;
  };

  let prevLat = 0;
  let prevLng = 0;
  let result = "";

  for (const [lat, lng] of points) {
    const iLat = Math.round(lat * 1e5);
    const iLng = Math.round(lng * 1e5);
    result += encodeValue(iLat - prevLat);
    result += encodeValue(iLng - prevLng);
    prevLat = iLat;
    prevLng = iLng;
  }

  return result;
}

/**
 * Interpola la posición exacta sobre la carretera de una polilínea decodificada,
 * normalizando respecto a `totalDistanceM` oficial de OSRM.
 */
export function interpolateAlongPolyline(
  points: LatLngTuple[],
  progressM: number,
  totalDistanceM: number,
): PolylineInterpolation {
  if (points.length === 0) {
    return {
      lat: 0,
      lng: 0,
      ratio: 0,
      completedPath: [],
      remainingPath: [],
      totalPolylineLengthM: 0,
    };
  }

  if (points.length === 1) {
    const [lat, lng] = points[0];
    const ratio = totalDistanceM > 0 ? clamp(progressM / totalDistanceM, 0, 1) : 1;
    return {
      lat,
      lng,
      ratio,
      completedPath: [points[0]],
      remainingPath: [points[0]],
      totalPolylineLengthM: 0,
    };
  }

  const cumulative: number[] = [0];
  let totalPolylineLengthM = 0;
  for (let i = 1; i < points.length; i++) {
    totalPolylineLengthM += haversineMeters(
      points[i - 1][0],
      points[i - 1][1],
      points[i][0],
      points[i][1],
    );
    cumulative.push(totalPolylineLengthM);
  }

  const ratio = totalDistanceM > 0 ? clamp(progressM / totalDistanceM, 0, 1) : 1;

  if (ratio <= 0 || totalPolylineLengthM === 0) {
    return {
      lat: points[0][0],
      lng: points[0][1],
      ratio: 0,
      completedPath: [points[0]],
      remainingPath: points,
      totalPolylineLengthM,
    };
  }

  if (ratio >= 1) {
    const last = points[points.length - 1];
    return {
      lat: last[0],
      lng: last[1],
      ratio: 1,
      completedPath: points,
      remainingPath: [last],
      totalPolylineLengthM,
    };
  }

  const targetLength = ratio * totalPolylineLengthM;
  for (let i = 1; i < points.length; i++) {
    const segStartDist = cumulative[i - 1];
    const segEndDist = cumulative[i];
    if (targetLength <= segEndDist) {
      const segLength = segEndDist - segStartDist;
      const t = segLength > 0 ? (targetLength - segStartDist) / segLength : 0;
      const lat = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t;
      const lng = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t;
      const splitPoint: LatLngTuple = [lat, lng];

      return {
        lat,
        lng,
        ratio,
        completedPath: [...points.slice(0, i), splitPoint],
        remainingPath: [splitPoint, ...points.slice(i)],
        totalPolylineLengthM,
      };
    }
  }

  const last = points[points.length - 1];
  return {
    lat: last[0],
    lng: last[1],
    ratio: 1,
    completedPath: points,
    remainingPath: [last],
    totalPolylineLengthM,
  };
}

export function sortSessionsChronologically<T extends Pick<ProgressSessionInput, "sessionDate" | "createdAt" | "id">>(
  sessions: T[],
): T[] {
  return [...sessions].sort((a, b) => {
    if (a.sessionDate !== b.sessionDate) {
      return a.sessionDate.localeCompare(b.sessionDate);
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt.localeCompare(b.createdAt);
    }
    return a.id - b.id;
  });
}

/**
 * Evalúa si un tramo se completa con un conjunto de sesiones candidatas + carryoverInM.
 * Determina la sesión exacta S_c que cruza legDistanceM, bloquea hasta S_c inclusive,
 * libera sesiones posteriores si el tramo se acortó, y calcula los metros sobrantes.
 */
export function evaluateLegCompletion(
  legDistanceM: number,
  carryoverInM: number,
  sessions: ProgressSessionInput[],
  fallbackDate: string,
): LegCompletionEvaluation {
  const ordered = sortSessionsChronologically(sessions);
  const totalSessionsM = ordered.reduce((sum, s) => sum + s.distanceM, 0);
  const totalCandidateM = carryoverInM + totalSessionsM;

  if (totalCandidateM < legDistanceM) {
    return {
      completed: false,
      totalCandidateM,
      completedAt: null,
      completingSessionId: null,
      lockedSessionIds: [],
      releasedSessionIds: [],
      lockedSessionsSumM: 0,
      carryoverOutM: 0,
    };
  }

  // Si el propio sobrante heredado ya alcanza o supera el destino, no se bloquea ninguna sesión nueva
  if (carryoverInM >= legDistanceM) {
    return {
      completed: true,
      totalCandidateM,
      completedAt: fallbackDate,
      completingSessionId: null,
      lockedSessionIds: [],
      releasedSessionIds: ordered.map((s) => s.id),
      lockedSessionsSumM: 0,
      carryoverOutM: carryoverInM - legDistanceM,
    };
  }

  let runningM = carryoverInM;
  let completingIndex = ordered.length - 1;
  for (let i = 0; i < ordered.length; i++) {
    runningM += ordered[i].distanceM;
    if (runningM >= legDistanceM) {
      completingIndex = i;
      break;
    }
  }

  const locked = ordered.slice(0, completingIndex + 1);
  const released = ordered.slice(completingIndex + 1);
  const lockedSessionsSumM = locked.reduce((sum, s) => sum + s.distanceM, 0);
  const completingSession = ordered[completingIndex];

  return {
    completed: true,
    totalCandidateM,
    completedAt: completingSession.sessionDate,
    completingSessionId: completingSession.id,
    lockedSessionIds: locked.map((s) => s.id),
    releasedSessionIds: released.map((s) => s.id),
    lockedSessionsSumM,
    carryoverOutM: carryoverInM + lockedSessionsSumM - legDistanceM,
  };
}

export function computeStats(params: {
  completedCount: number;
  activeLeg: { distanceM: number; progressM: number } | null;
  allSessions: Array<{ distanceM: number; activityType: ActivityType; legId: number | null }>;
  unassignedCarryoverM: number;
}): StatsDto {
  let totalMeters = 0;
  let runSessions = 0;
  let walkSessions = 0;
  let runMeters = 0;
  let walkMeters = 0;
  let unassignedPendingM = 0;

  for (const s of params.allSessions) {
    totalMeters += s.distanceM;
    if (s.activityType === "run") {
      runSessions += 1;
      runMeters += s.distanceM;
    } else {
      walkSessions += 1;
      walkMeters += s.distanceM;
    }
    if (s.legId === null) {
      unassignedPendingM += s.distanceM;
    }
  }

  const activeDistanceM = params.activeLeg?.distanceM ?? 0;
  const activeProgressM = params.activeLeg ? Math.min(params.activeLeg.progressM, activeDistanceM) : 0;
  const activeRemainingM = params.activeLeg ? Math.max(0, activeDistanceM - activeProgressM) : 0;
  const activePercent =
    activeDistanceM > 0 ? Math.min(100, (activeProgressM / activeDistanceM) * 100) : 0;
  const unassignedAvailableM = params.unassignedCarryoverM + unassignedPendingM;

  return {
    totalMeters,
    totalKm: metersToKm(totalMeters),
    totalSessions: params.allSessions.length,
    runSessions,
    walkSessions,
    runMeters,
    runKm: metersToKm(runMeters),
    walkMeters,
    walkKm: metersToKm(walkMeters),
    completedCount: params.completedCount,
    activeProgressM,
    activeProgressKm: metersToKm(activeProgressM),
    activeDistanceM,
    activeDistanceKm: metersToKm(activeDistanceM),
    activeRemainingM,
    activeRemainingKm: metersToKm(activeRemainingM),
    activePercent,
    unassignedPendingM,
    unassignedPendingKm: metersToKm(unassignedPendingM),
    unassignedAvailableM,
    unassignedAvailableKm: metersToKm(unassignedAvailableM),
  };
}
