import { BACKUP_SCHEMA_VERSION, GEOCODE_MIN_MOVE_M, INITIAL_ORIGIN, todayIsoDate } from "../shared/constants";
import {
  computeStats,
  decodePolyline,
  haversineMeters,
  interpolateAlongPolyline,
  metersToKm,
} from "../shared/progress";
import type {
  ActiveLegDto,
  ActivityType,
  AppStateResponse,
  CelebrationPayload,
  ExportBackupPayload,
  JourneyStateDto,
  LegDto,
  SessionDto,
} from "../shared/types";
import { reverseGeocodePlace } from "./geo";

interface JourneyRow {
  id: number;
  initial_origin_name: string;
  initial_origin_lat: number;
  initial_origin_lng: number;
  current_origin_name: string;
  current_origin_lat: number;
  current_origin_lng: number;
  active_leg_id: number | null;
  unassigned_carryover_m: number;
  current_lat: number;
  current_lng: number;
  current_place_label: string;
  current_place_geocoded_lat: number | null;
  current_place_geocoded_lng: number | null;
  reset_in_progress: number;
  updated_at: string;
}

interface LegRow {
  id: number;
  order_index: number;
  status: "active" | "completed";
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  destination_name: string;
  destination_short_name: string;
  destination_lat: number;
  destination_lng: number;
  distance_m: number;
  carryover_in_m: number;
  carryover_out_m: number;
  route_polyline: string;
  route_provider: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SessionRow {
  id: number;
  session_date: string;
  distance_m: number;
  activity_type: ActivityType;
  note: string | null;
  leg_id: number | null;
  locked: number;
  created_at: string;
  updated_at: string;
  leg_destination_short_name?: string | null;
  leg_order_index?: number | null;
}

export function mapJourneyRow(row: JourneyRow): JourneyStateDto {
  return {
    id: row.id,
    initialOriginName: row.initial_origin_name,
    initialOriginLat: row.initial_origin_lat,
    initialOriginLng: row.initial_origin_lng,
    currentOriginName: row.current_origin_name,
    currentOriginLat: row.current_origin_lat,
    currentOriginLng: row.current_origin_lng,
    activeLegId: row.active_leg_id,
    unassignedCarryoverM: row.unassigned_carryover_m,
    unassignedCarryoverKm: metersToKm(row.unassigned_carryover_m),
    currentLat: row.current_lat,
    currentLng: row.current_lng,
    currentPlaceLabel: row.current_place_label,
    currentPlaceGeocodedLat: row.current_place_geocoded_lat,
    currentPlaceGeocodedLng: row.current_place_geocoded_lng,
    updatedAt: row.updated_at,
  };
}

export function mapLegRow(row: LegRow): LegDto {
  return {
    id: row.id,
    orderIndex: row.order_index,
    status: row.status,
    originName: row.origin_name,
    originLat: row.origin_lat,
    originLng: row.origin_lng,
    destinationName: row.destination_name,
    destinationShortName: row.destination_short_name,
    destinationLat: row.destination_lat,
    destinationLng: row.destination_lng,
    distanceM: row.distance_m,
    distanceKm: metersToKm(row.distance_m),
    carryoverInM: row.carryover_in_m,
    carryoverInKm: metersToKm(row.carryover_in_m),
    carryoverOutM: row.carryover_out_m,
    carryoverOutKm: metersToKm(row.carryover_out_m),
    routePolyline: row.route_polyline,
    routeProvider: row.route_provider,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapSessionRow(row: SessionRow): SessionDto {
  return {
    id: row.id,
    sessionDate: row.session_date,
    distanceM: row.distance_m,
    distanceKm: metersToKm(row.distance_m),
    activityType: row.activity_type,
    note: row.note,
    legId: row.leg_id,
    locked: row.locked === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    legDestinationShortName: row.leg_destination_short_name ?? null,
    legOrderIndex: row.leg_order_index ?? null,
  };
}

export async function getJourneyRow(db: D1Database): Promise<JourneyRow> {
  const row = await db.prepare("SELECT * FROM journey_state WHERE id = 1").first<JourneyRow>();
  if (!row) {
    throw new Error("El estado inicial de la base de datos no existe. Aplica las migraciones D1.");
  }
  return row;
}

export async function getActiveLegRow(db: D1Database): Promise<LegRow | null> {
  return await db.prepare("SELECT * FROM legs WHERE status = 'active' LIMIT 1").first<LegRow>();
}

export async function getCompletedLegRows(db: D1Database): Promise<LegRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM legs WHERE status = 'completed' ORDER BY order_index ASC")
    .all<LegRow>();
  return results;
}

export async function getSessionsForLeg(db: D1Database, legId: number): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM sessions WHERE leg_id = ? ORDER BY session_date ASC, created_at ASC, id ASC",
    )
    .bind(legId)
    .all<SessionRow>();
  return results;
}

export async function getPendingSessionsRows(db: D1Database): Promise<SessionRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM sessions WHERE leg_id IS NULL ORDER BY session_date ASC, created_at ASC, id ASC")
    .all<SessionRow>();
  return results;
}

export async function getNextLegOrderIndex(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COALESCE(MAX(order_index), 0) + 1 AS next_order FROM legs")
    .first<{ next_order: number }>();
  return row?.next_order ?? 1;
}

export async function getLastCompletedDate(db: D1Database): Promise<string> {
  const row = await db
    .prepare(
      "SELECT completed_at FROM legs WHERE status = 'completed' AND completed_at IS NOT NULL ORDER BY order_index DESC LIMIT 1",
    )
    .first<{ completed_at: string }>();
  return row?.completed_at ?? todayIsoDate();
}

export async function resolvePlaceLabelIfMoved(params: {
  lat: number;
  lng: number;
  currentPlaceLabel: string;
  lastGeocodedLat: number | null;
  lastGeocodedLng: number | null;
  fallbackLabel: string;
  forceGeocode?: boolean;
}): Promise<{ label: string; geocodedLat: number | null; geocodedLng: number | null }> {
  const hasPrev =
    params.lastGeocodedLat !== null &&
    params.lastGeocodedLng !== null &&
    Number.isFinite(params.lastGeocodedLat) &&
    Number.isFinite(params.lastGeocodedLng);

  const movedM = hasPrev
    ? haversineMeters(params.lastGeocodedLat!, params.lastGeocodedLng!, params.lat, params.lng)
    : Number.POSITIVE_INFINITY;

  if (!params.forceGeocode && movedM < GEOCODE_MIN_MOVE_M) {
    return {
      label: params.currentPlaceLabel,
      geocodedLat: params.lastGeocodedLat,
      geocodedLng: params.lastGeocodedLng,
    };
  }

  const label = await reverseGeocodePlace(params.lat, params.lng);
  if (label) {
    return {
      label,
      geocodedLat: params.lat,
      geocodedLng: params.lng,
    };
  }

  return {
    label: params.currentPlaceLabel || params.fallbackLabel,
    geocodedLat: params.lastGeocodedLat,
    geocodedLng: params.lastGeocodedLng,
  };
}

/**
 * Carga el estado completo de la aplicación SIN decodificar polilíneas (< 1 ms de CPU en el Worker).
 */
export async function loadAppState(db: D1Database): Promise<AppStateResponse> {
  const [journeyRow, legRows, sessionRows] = await Promise.all([
    getJourneyRow(db),
    db.prepare("SELECT * FROM legs ORDER BY order_index ASC").all<LegRow>(),
    db
      .prepare(
        `SELECT s.*, l.destination_short_name AS leg_destination_short_name, l.order_index AS leg_order_index
         FROM sessions s
         LEFT JOIN legs l ON l.id = s.leg_id
         ORDER BY s.session_date DESC, s.id DESC`,
      )
      .all<SessionRow>(),
  ]);

  const completedLegs: LegDto[] = [];
  let activeLegRow: LegRow | null = null;
  for (const row of legRows.results) {
    if (row.status === "completed") {
      completedLegs.push(mapLegRow(row));
    } else {
      activeLegRow = row;
    }
  }

  const allSessions = sessionRows.results.map(mapSessionRow);
  const pendingSessions = allSessions.filter((s) => s.legId === null);

  let activeLeg: ActiveLegDto | null = null;
  if (activeLegRow) {
    const legSessions = allSessions
      .filter((s) => s.legId === activeLegRow!.id)
      .sort((a, b) => {
        if (a.sessionDate !== b.sessionDate) return a.sessionDate.localeCompare(b.sessionDate);
        if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
        return a.id - b.id;
      });
    const sessionsDistanceM = legSessions.reduce((sum, s) => sum + s.distanceM, 0);
    const progressM = activeLegRow.carryover_in_m + sessionsDistanceM;
    const remainingM = Math.max(0, activeLegRow.distance_m - progressM);
    const percent =
      activeLegRow.distance_m > 0
        ? Math.min(100, (progressM / activeLegRow.distance_m) * 100)
        : 0;

    activeLeg = {
      ...mapLegRow(activeLegRow),
      sessionsDistanceM,
      sessionsDistanceKm: metersToKm(sessionsDistanceM),
      progressM,
      progressKm: metersToKm(progressM),
      remainingM,
      remainingKm: metersToKm(remainingM),
      percent,
      sessions: legSessions,
    };
  }

  const stats = computeStats({
    completedCount: completedLegs.length,
    activeLeg: activeLeg
      ? { distanceM: activeLeg.distanceM, progressM: activeLeg.progressM }
      : null,
    allSessions,
    unassignedCarryoverM: journeyRow.unassigned_carryover_m,
  });

  return {
    journey: mapJourneyRow(journeyRow),
    stats,
    activeLeg,
    completedLegs,
    pendingSessions,
  };
}

export async function listSessions(
  db: D1Database,
  month?: string,
): Promise<{
  sessions: SessionDto[];
  monthTotalM: number;
  monthCount: number;
  runCount: number;
  walkCount: number;
}> {
  let rows: SessionRow[];
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const start = `${month}-01`;
    const end = `${month}-31`;
    const res = await db
      .prepare(
        `SELECT s.*, l.destination_short_name AS leg_destination_short_name, l.order_index AS leg_order_index
         FROM sessions s
         LEFT JOIN legs l ON l.id = s.leg_id
         WHERE s.session_date >= ? AND s.session_date <= ?
         ORDER BY s.session_date DESC, s.created_at DESC, s.id DESC`,
      )
      .bind(start, end)
      .all<SessionRow>();
    rows = res.results;
  } else {
    const res = await db
      .prepare(
        `SELECT s.*, l.destination_short_name AS leg_destination_short_name, l.order_index AS leg_order_index
         FROM sessions s
         LEFT JOIN legs l ON l.id = s.leg_id
         ORDER BY s.session_date DESC, s.created_at DESC, s.id DESC`,
      )
      .all<SessionRow>();
    rows = res.results;
  }

  let monthTotalM = 0;
  let runCount = 0;
  let walkCount = 0;
  for (const r of rows) {
    monthTotalM += r.distance_m;
    if (r.activity_type === "run") runCount += 1;
    else walkCount += 1;
  }

  return {
    sessions: rows.map(mapSessionRow),
    monthTotalM,
    monthCount: rows.length,
    runCount,
    walkCount,
  };
}

export function buildCompletionStatements(params: {
  db: D1Database;
  legId: number;
  destinationName: string;
  destinationShortName: string;
  destinationLat: number;
  destinationLng: number;
  completedAt: string;
  carryoverOutM: number;
  lockedSessionIds: number[];
  releasedSessionIds: number[];
  nowIso: string;
}): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];

  for (const sid of params.lockedSessionIds) {
    statements.push(
      params.db
        .prepare("UPDATE sessions SET leg_id = ?, locked = 1, updated_at = ? WHERE id = ?")
        .bind(params.legId, params.nowIso, sid),
    );
  }

  for (const sid of params.releasedSessionIds) {
    statements.push(
      params.db
        .prepare("UPDATE sessions SET leg_id = NULL, locked = 0, updated_at = ? WHERE id = ?")
        .bind(params.nowIso, sid),
    );
  }

  statements.push(
    params.db
      .prepare(
        `UPDATE legs
         SET status = 'completed', carryover_out_m = ?, completed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'active'`,
      )
      .bind(params.carryoverOutM, params.completedAt, params.nowIso, params.legId),
  );

  statements.push(
    params.db
      .prepare(
        `UPDATE journey_state
         SET current_origin_name = ?,
             current_origin_lat = ?,
             current_origin_lng = ?,
             active_leg_id = NULL,
             unassigned_carryover_m = ?,
             current_lat = ?,
             current_lng = ?,
             current_place_label = ?,
             current_place_geocoded_lat = ?,
             current_place_geocoded_lng = ?,
             updated_at = ?
         WHERE id = 1`,
      )
      .bind(
        params.destinationName,
        params.destinationLat,
        params.destinationLng,
        params.carryoverOutM,
        params.destinationLat,
        params.destinationLng,
        `en ${params.destinationShortName}`,
        params.destinationLat,
        params.destinationLng,
        params.nowIso,
      ),
  );

  return statements;
}

export function buildCelebrationPayload(
  legRow: LegRow,
  completedAt: string,
  carryoverOutM: number,
  releasedSessionsCount: number,
): CelebrationPayload {
  return {
    leg: {
      ...mapLegRow(legRow),
      status: "completed",
      completedAt,
      carryoverOutM,
      carryoverOutKm: metersToKm(carryoverOutM),
    },
    surplusM: carryoverOutM,
    surplusKm: metersToKm(carryoverOutM),
    releasedSessionsCount,
  };
}

export async function buildExportBackup(db: D1Database): Promise<ExportBackupPayload> {
  const [journey, legs, sessions] = await Promise.all([
    getJourneyRow(db),
    db.prepare("SELECT * FROM legs ORDER BY order_index ASC").all<Record<string, unknown>>(),
    db.prepare("SELECT * FROM sessions ORDER BY session_date ASC, id ASC").all<Record<string, unknown>>(),
  ]);

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appName: "Recorrido virtual (La Línea Roja)",
    exportedAt: new Date().toISOString(),
    journeyState: journey as unknown as Record<string, unknown>,
    legs: legs.results,
    sessions: sessions.results,
  };
}

export async function executeAtomicReset(db: D1Database): Promise<void> {
  const nowIso = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE journey_state SET reset_in_progress = 1, active_leg_id = NULL, updated_at = ? WHERE id = 1").bind(nowIso),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM legs"),
    db
      .prepare(
        `UPDATE journey_state
         SET initial_origin_name = ?,
             initial_origin_lat = ?,
             initial_origin_lng = ?,
             current_origin_name = ?,
             current_origin_lat = ?,
             current_origin_lng = ?,
             active_leg_id = NULL,
             unassigned_carryover_m = 0,
             current_lat = ?,
             current_lng = ?,
             current_place_label = ?,
             current_place_geocoded_lat = NULL,
             current_place_geocoded_lng = NULL,
             reset_in_progress = 0,
             updated_at = ?
         WHERE id = 1`,
      )
      .bind(
        INITIAL_ORIGIN.name,
        INITIAL_ORIGIN.lat,
        INITIAL_ORIGIN.lng,
        INITIAL_ORIGIN.name,
        INITIAL_ORIGIN.lat,
        INITIAL_ORIGIN.lng,
        INITIAL_ORIGIN.lat,
        INITIAL_ORIGIN.lng,
        INITIAL_ORIGIN.placeLabel,
        nowIso,
      ),
  ]);
}

export async function recalculateActiveLegPosition(params: {
  db: D1Database;
  activeLeg: LegRow;
  progressM: number;
  journey: JourneyRow;
}): Promise<{ lat: number; lng: number; label: string; geocodedLat: number | null; geocodedLng: number | null }> {
  const points = decodePolyline(params.activeLeg.route_polyline);
  const interpolated = interpolateAlongPolyline(points, params.progressM, params.activeLeg.distance_m);
  const lat = points.length > 0 ? interpolated.lat : params.activeLeg.origin_lat;
  const lng = points.length > 0 ? interpolated.lng : params.activeLeg.origin_lng;

  if (params.progressM === 0) {
    return {
      lat: params.activeLeg.origin_lat,
      lng: params.activeLeg.origin_lng,
      label:
        params.activeLeg.order_index === 1
          ? INITIAL_ORIGIN.placeLabel
          : `en ${params.activeLeg.origin_name.split(",")[0].trim()}`,
      geocodedLat: params.journey.current_place_geocoded_lat,
      geocodedLng: params.journey.current_place_geocoded_lng,
    };
  }

  const place = await resolvePlaceLabelIfMoved({
    lat,
    lng,
    currentPlaceLabel: params.journey.current_place_label,
    lastGeocodedLat: params.journey.current_place_geocoded_lat,
    lastGeocodedLng: params.journey.current_place_geocoded_lng,
    fallbackLabel: `en ruta hacia ${params.activeLeg.destination_short_name}`,
  });

  return { lat, lng, ...place };
}
