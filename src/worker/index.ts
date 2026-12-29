import { Hono } from "hono";
import { z } from "zod";
import {
  MAX_NOTE_LENGTH,
  RESET_CONFIRMATION_WORD,
  RESET_HEADER_NAME,
  RESET_HEADER_VALUE,
  todayIsoDate,
} from "../shared/constants";
import {
  decodePolyline,
  evaluateLegCompletion,
  interpolateAlongPolyline,
  metersToKm,
  parseKmToMeters,
  type ProgressSessionInput,
} from "../shared/progress";
import type { AutoCompleteRequiredResponse } from "../shared/types";
import { getAuthUserEmail, requireCloudflareAccess } from "./auth";
import type { AuthVariables, WorkerEnv } from "./env";
import { computeRoadRoute, GeoError, searchPlaces } from "./geo";
import {
  buildCelebrationPayload,
  buildCompletionStatements,
  buildExportBackup,
  executeAtomicReset,
  getActiveLegRow,
  getJourneyRow,
  getLastCompletedDate,
  getNextLegOrderIndex,
  getPendingSessionsRows,
  getSessionsForLeg,
  listSessions,
  loadAppState,
  mapSessionRow,
  recalculateActiveLegPosition,
  resolvePlaceLabelIfMoved,
} from "./state";

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const destinationSchema = z.object({
  destinationName: z.string().trim().min(2, "Indica el nombre completo del destino.").max(300),
  destinationShortName: z.string().trim().min(1, "Indica un nombre corto para el destino.").max(120),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  confirmAutoComplete: z.boolean().optional(),
});

const sessionBodySchema = z.object({
  sessionDate: z
    .string()
    .trim()
    .regex(isoDateRegex, "La fecha debe tener formato AAAA-MM-DD."),
  distanceKm: z.union([z.number(), z.string()]),
  activityType: z.enum(["run", "walk"], {
    message: "El tipo de actividad debe ser correr o andar.",
  }),
  note: z
    .string()
    .trim()
    .max(MAX_NOTE_LENGTH, `La nota no puede superar los ${MAX_NOTE_LENGTH} caracteres.`)
    .optional()
    .nullable(),
  confirmAutoComplete: z.boolean().optional(),
});

const resetSchema = z.object({
  confirmation: z.string(),
});

function parseDistanceField(raw: string | number): { ok: true; meters: number } | { ok: false; message: string } {
  try {
    return { ok: true, meters: parseKmToMeters(raw) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Distancia no válida." };
  }
}

function toProgressInput(row: {
  id: number;
  session_date: string;
  distance_m: number;
  activity_type: "run" | "walk";
  created_at: string;
}): ProgressSessionInput {
  return {
    id: row.id,
    sessionDate: row.session_date,
    distanceM: row.distance_m,
    activityType: row.activity_type,
    createdAt: row.created_at,
  };
}

function buildAutoCompleteError(params: {
  currentProgressM: number;
  newDistanceM: number;
  surplusM: number;
  destinationShortName: string;
}): AutoCompleteRequiredResponse {
  return {
    error: `Con tu progreso actual (${metersToKm(params.currentProgressM).toFixed(1).replace(".", ",")} km) completarías «${params.destinationShortName}» (${metersToKm(params.newDistanceM).toFixed(1).replace(".", ",")} km) al instante. Confirma para cerrarlo y guardar el sobrante.`,
    code: "AUTO_COMPLETE_CONFIRMATION_REQUIRED",
    requiresConfirmation: true,
    currentProgressKm: metersToKm(params.currentProgressM),
    newDistanceKm: metersToKm(params.newDistanceM),
    surplusKm: metersToKm(params.surplusM),
    destinationShortName: params.destinationShortName,
  };
}

function parsePositiveIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export const app = new Hono<{ Bindings: WorkerEnv; Variables: AuthVariables }>();

app.onError((err, c) => {
  if (err instanceof GeoError) {
    return c.json({ error: err.message, code: err.code }, err.status);
  }
  console.error(
    JSON.stringify({
      scope: "api",
      message: "unhandled_error",
      path: c.req.path,
      error: err instanceof Error ? err.message : String(err),
    }),
  );
  return c.json(
    {
      error: "Se ha producido un error inesperado en el servidor.",
      code: "INTERNAL_ERROR",
    },
    500,
  );
});

app.use("/api/*", requireCloudflareAccess);

app.get("/api/health", async (c) => {
  const email = getAuthUserEmail(c);
  const check = await c.env.DB.prepare("SELECT id FROM journey_state WHERE id = 1").first();
  return c.json({ ok: true, email, d1Ok: Boolean(check) });
});

app.get("/api/state", async (c) => {
  const state = await loadAppState(c.env.DB);
  return c.json(state);
});

app.get("/api/places/search", async (c) => {
  const q = c.req.query("q") ?? "";
  if (q.trim().length < 2) {
    return c.json({ results: [] });
  }
  const results = await searchPlaces(q);
  return c.json({ results });
});

app.post("/api/legs/current", async (c) => {
  const json = await c.req.json().catch(() => null);
  const parsed = destinationSchema.safeParse(json);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? "Datos de destino no válidos.", code: "VALIDATION_ERROR" },
      400,
    );
  }

  const db = c.env.DB;
  const existingActive = await getActiveLegRow(db);
  if (existingActive) {
    return c.json(
      {
        error: "Ya tienes un destino en curso. Cámbialo o elimínalo desde Gestión antes de elegir otro.",
        code: "ACTIVE_LEG_EXISTS",
      },
      409,
    );
  }

  const journey = await getJourneyRow(db);
  const route = await computeRoadRoute(
    { lat: journey.current_origin_lat, lng: journey.current_origin_lng },
    { lat: parsed.data.lat, lng: parsed.data.lng },
    c.env,
  );

  const pendingRows = await getPendingSessionsRows(db);
  const carryoverInM = journey.unassigned_carryover_m;
  const fallbackDate = await getLastCompletedDate(db);
  const evalRes = evaluateLegCompletion(
    route.distanceM,
    carryoverInM,
    pendingRows.map(toProgressInput),
    fallbackDate,
  );

  if (evalRes.completed && !parsed.data.confirmAutoComplete) {
    return c.json(
      buildAutoCompleteError({
        currentProgressM: evalRes.totalCandidateM,
        newDistanceM: route.distanceM,
        surplusM: evalRes.carryoverOutM,
        destinationShortName: parsed.data.destinationShortName,
      }),
      409,
    );
  }

  const orderIndex = await getNextLegOrderIndex(db);
  const nowIso = new Date().toISOString();

  // Inserta el tramo activo primero para obtener su ID (la restricción única parcial impide duplicados)
  const insertRes = await db
    .prepare(
      `INSERT INTO legs (
        order_index, status, origin_name, origin_lat, origin_lng,
        destination_name, destination_short_name, destination_lat, destination_lng,
        distance_m, carryover_in_m, carryover_out_m, route_polyline, route_provider,
        completed_at, created_at, updated_at
      ) VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?)`,
    )
    .bind(
      orderIndex,
      journey.current_origin_name,
      journey.current_origin_lat,
      journey.current_origin_lng,
      parsed.data.destinationName,
      parsed.data.destinationShortName,
      parsed.data.lat,
      parsed.data.lng,
      route.distanceM,
      carryoverInM,
      route.polyline,
      route.provider,
      nowIso,
      nowIso,
    )
    .run();

  const newLegId = Number(insertRes.meta.last_row_id);
  const newLegRow = await db.prepare("SELECT * FROM legs WHERE id = ?").bind(newLegId).first<NonNullable<typeof existingActive>>();

  if (evalRes.completed && newLegRow) {
    const completionStmts = buildCompletionStatements({
      db,
      legId: newLegId,
      destinationName: parsed.data.destinationName,
      destinationShortName: parsed.data.destinationShortName,
      destinationLat: parsed.data.lat,
      destinationLng: parsed.data.lng,
      completedAt: evalRes.completedAt ?? fallbackDate,
      carryoverOutM: evalRes.carryoverOutM,
      lockedSessionIds: evalRes.lockedSessionIds,
      releasedSessionIds: evalRes.releasedSessionIds,
      nowIso,
    });
    await db.batch(completionStmts);
    const state = await loadAppState(db);
    return c.json(
      {
        state,
        completedNow: true,
        celebration: buildCelebrationPayload(
          newLegRow,
          evalRes.completedAt ?? fallbackDate,
          evalRes.carryoverOutM,
          evalRes.releasedSessionIds.length,
        ),
      },
      201,
    );
  }

  // No completado: asigna sesiones pendientes al nuevo tramo y actualiza la posición actual
  const points = decodePolyline(route.polyline);
  const interpolated = interpolateAlongPolyline(points, evalRes.totalCandidateM, route.distanceM);
  const curLat = points.length > 0 && evalRes.totalCandidateM > 0 ? interpolated.lat : journey.current_origin_lat;
  const curLng = points.length > 0 && evalRes.totalCandidateM > 0 ? interpolated.lng : journey.current_origin_lng;

  let placeLabel = journey.current_place_label;
  let geoLat = journey.current_place_geocoded_lat;
  let geoLng = journey.current_place_geocoded_lng;

  if (evalRes.totalCandidateM > 0) {
    const resolved = await resolvePlaceLabelIfMoved({
      lat: curLat,
      lng: curLng,
      currentPlaceLabel: placeLabel,
      lastGeocodedLat: geoLat,
      lastGeocodedLng: geoLng,
      fallbackLabel: `en ruta hacia ${parsed.data.destinationShortName}`,
    });
    placeLabel = resolved.label;
    geoLat = resolved.geocodedLat;
    geoLng = resolved.geocodedLng;
  }

  const batchStmts: D1PreparedStatement[] = [
    db
      .prepare("UPDATE sessions SET leg_id = ?, updated_at = ? WHERE leg_id IS NULL")
      .bind(newLegId, nowIso),
    db
      .prepare(
        `UPDATE journey_state
         SET active_leg_id = ?,
             unassigned_carryover_m = 0,
             current_lat = ?,
             current_lng = ?,
             current_place_label = ?,
             current_place_geocoded_lat = ?,
             current_place_geocoded_lng = ?,
             updated_at = ?
         WHERE id = 1`,
      )
      .bind(newLegId, curLat, curLng, placeLabel, geoLat, geoLng, nowIso),
  ];

  await db.batch(batchStmts);
  const state = await loadAppState(db);
  return c.json({ state, completedNow: false }, 201);
});

app.put("/api/legs/current", async (c) => {
  const json = await c.req.json().catch(() => null);
  const parsed = destinationSchema.safeParse(json);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? "Datos de destino no válidos.", code: "VALIDATION_ERROR" },
      400,
    );
  }

  const db = c.env.DB;
  const activeLeg = await getActiveLegRow(db);
  if (!activeLeg) {
    return c.json(
      { error: "No hay ningún destino en curso para modificar.", code: "NO_ACTIVE_LEG" },
      404,
    );
  }

  const journey = await getJourneyRow(db);
  const route = await computeRoadRoute(
    { lat: activeLeg.origin_lat, lng: activeLeg.origin_lng },
    { lat: parsed.data.lat, lng: parsed.data.lng },
    c.env,
  );

  const legSessions = await getSessionsForLeg(db, activeLeg.id);
  const fallbackDate = await getLastCompletedDate(db);
  const evalRes = evaluateLegCompletion(
    route.distanceM,
    activeLeg.carryover_in_m,
    legSessions.map(toProgressInput),
    fallbackDate,
  );

  if (evalRes.completed && !parsed.data.confirmAutoComplete) {
    return c.json(
      buildAutoCompleteError({
        currentProgressM: evalRes.totalCandidateM,
        newDistanceM: route.distanceM,
        surplusM: evalRes.carryoverOutM,
        destinationShortName: parsed.data.destinationShortName,
      }),
      409,
    );
  }

  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `UPDATE legs
       SET destination_name = ?,
           destination_short_name = ?,
           destination_lat = ?,
           destination_lng = ?,
           distance_m = ?,
           route_polyline = ?,
           route_provider = ?,
           updated_at = ?
       WHERE id = ? AND status = 'active'`,
    )
    .bind(
      parsed.data.destinationName,
      parsed.data.destinationShortName,
      parsed.data.lat,
      parsed.data.lng,
      route.distanceM,
      route.polyline,
      route.provider,
      nowIso,
      activeLeg.id,
    )
    .run();

  const updatedLeg = {
    ...activeLeg,
    destination_name: parsed.data.destinationName,
    destination_short_name: parsed.data.destinationShortName,
    destination_lat: parsed.data.lat,
    destination_lng: parsed.data.lng,
    distance_m: route.distanceM,
    route_polyline: route.polyline,
    route_provider: route.provider,
    updated_at: nowIso,
  };

  if (evalRes.completed) {
    const completionStmts = buildCompletionStatements({
      db,
      legId: activeLeg.id,
      destinationName: parsed.data.destinationName,
      destinationShortName: parsed.data.destinationShortName,
      destinationLat: parsed.data.lat,
      destinationLng: parsed.data.lng,
      completedAt: evalRes.completedAt ?? fallbackDate,
      carryoverOutM: evalRes.carryoverOutM,
      lockedSessionIds: evalRes.lockedSessionIds,
      releasedSessionIds: evalRes.releasedSessionIds,
      nowIso,
    });
    await db.batch(completionStmts);
    const state = await loadAppState(db);
    return c.json({
      state,
      completedNow: true,
      celebration: buildCelebrationPayload(
        updatedLeg,
        evalRes.completedAt ?? fallbackDate,
        evalRes.carryoverOutM,
        evalRes.releasedSessionIds.length,
      ),
    });
  }

  const pos = await recalculateActiveLegPosition({
    db,
    activeLeg: updatedLeg,
    progressM: evalRes.totalCandidateM,
    journey,
  });

  await db
    .prepare(
      `UPDATE journey_state
       SET current_lat = ?,
           current_lng = ?,
           current_place_label = ?,
           current_place_geocoded_lat = ?,
           current_place_geocoded_lng = ?,
           updated_at = ?
       WHERE id = 1`,
    )
    .bind(pos.lat, pos.lng, pos.label, pos.geocodedLat, pos.geocodedLng, nowIso)
    .run();

  const state = await loadAppState(db);
  return c.json({ state, completedNow: false });
});

app.delete("/api/legs/current", async (c) => {
  const db = c.env.DB;
  const activeLeg = await getActiveLegRow(db);
  if (!activeLeg) {
    return c.json(
      { error: "No hay ningún destino en curso para eliminar.", code: "NO_ACTIVE_LEG" },
      404,
    );
  }

  const nowIso = new Date().toISOString();
  const originLabel =
    activeLeg.order_index === 1
      ? "en Illescas"
      : `en ${activeLeg.origin_name.split(",")[0].trim()}`;

  await db.batch([
    db
      .prepare("UPDATE sessions SET leg_id = NULL, updated_at = ? WHERE leg_id = ? AND locked = 0")
      .bind(nowIso, activeLeg.id),
    db
      .prepare(
        `UPDATE journey_state
         SET active_leg_id = NULL,
             unassigned_carryover_m = unassigned_carryover_m + ?,
             current_lat = ?,
             current_lng = ?,
             current_place_label = ?,
             current_place_geocoded_lat = ?,
             current_place_geocoded_lng = ?,
             updated_at = ?
         WHERE id = 1`,
      )
      .bind(
        activeLeg.carryover_in_m,
        activeLeg.origin_lat,
        activeLeg.origin_lng,
        originLabel,
        activeLeg.origin_lat,
        activeLeg.origin_lng,
        nowIso,
      ),
    db.prepare("DELETE FROM legs WHERE id = ? AND status = 'active'").bind(activeLeg.id),
  ]);

  const state = await loadAppState(db);
  return c.json({ state });
});

app.get("/api/sessions", async (c) => {
  const month = c.req.query("month");
  const result = await listSessions(c.env.DB, month);
  return c.json({
    sessions: result.sessions,
    monthTotalM: result.monthTotalM,
    monthTotalKm: metersToKm(result.monthTotalM),
    monthCount: result.monthCount,
    runCount: result.runCount,
    walkCount: result.walkCount,
  });
});

app.post("/api/sessions", async (c) => {
  const json = await c.req.json().catch(() => null);
  const parsed = sessionBodySchema.safeParse(json);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? "Datos de sesión no válidos.", code: "VALIDATION_ERROR" },
      400,
    );
  }

  const dist = parseDistanceField(parsed.data.distanceKm);
  if (!dist.ok) {
    return c.json({ error: dist.message, code: "INVALID_DISTANCE" }, 400);
  }

  const db = c.env.DB;
  const activeLeg = await getActiveLegRow(db);
  const journey = await getJourneyRow(db);
  const nowIso = new Date().toISOString();
  const note = parsed.data.note ? parsed.data.note.trim() || null : null;

  const insertRes = await db
    .prepare(
      `INSERT INTO sessions (session_date, distance_m, activity_type, note, leg_id, locked, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(
      parsed.data.sessionDate,
      dist.meters,
      parsed.data.activityType,
      note,
      activeLeg ? activeLeg.id : null,
      nowIso,
      nowIso,
    )
    .run();

  const sessionId = Number(insertRes.meta.last_row_id);
  const createdSessionRow = await db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .bind(sessionId)
    .first<{
      id: number;
      session_date: string;
      distance_m: number;
      activity_type: "run" | "walk";
      note: string | null;
      leg_id: number | null;
      locked: number;
      created_at: string;
      updated_at: string;
    }>();

  let celebration = undefined;

  if (activeLeg) {
    const legSessions = await getSessionsForLeg(db, activeLeg.id);
    const fallbackDate = parsed.data.sessionDate;
    const evalRes = evaluateLegCompletion(
      activeLeg.distance_m,
      activeLeg.carryover_in_m,
      legSessions.map(toProgressInput),
      fallbackDate,
    );

    if (evalRes.completed) {
      const completionStmts = buildCompletionStatements({
        db,
        legId: activeLeg.id,
        destinationName: activeLeg.destination_name,
        destinationShortName: activeLeg.destination_short_name,
        destinationLat: activeLeg.destination_lat,
        destinationLng: activeLeg.destination_lng,
        completedAt: evalRes.completedAt ?? parsed.data.sessionDate,
        carryoverOutM: evalRes.carryoverOutM,
        lockedSessionIds: evalRes.lockedSessionIds,
        releasedSessionIds: evalRes.releasedSessionIds,
        nowIso,
      });
      await db.batch(completionStmts);
      celebration = buildCelebrationPayload(
        activeLeg,
        evalRes.completedAt ?? parsed.data.sessionDate,
        evalRes.carryoverOutM,
        evalRes.releasedSessionIds.length,
      );
    } else {
      const pos = await recalculateActiveLegPosition({
        db,
        activeLeg,
        progressM: evalRes.totalCandidateM,
        journey,
      });
      await db
        .prepare(
          `UPDATE journey_state
           SET current_lat = ?,
               current_lng = ?,
               current_place_label = ?,
               current_place_geocoded_lat = ?,
               current_place_geocoded_lng = ?,
               updated_at = ?
           WHERE id = 1`,
        )
        .bind(pos.lat, pos.lng, pos.label, pos.geocodedLat, pos.geocodedLng, nowIso)
        .run();
    }
  }

  const finalSessionRow = await db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .bind(sessionId)
    .first<NonNullable<typeof createdSessionRow>>();

  const state = await loadAppState(db);
  return c.json(
    {
      session: finalSessionRow ? mapSessionRow(finalSessionRow) : createdSessionRow ? mapSessionRow(createdSessionRow) : null,
      state,
      ...(celebration ? { celebration } : {}),
    },
    201,
  );
});

app.put("/api/sessions/:id", async (c) => {
  const id = parsePositiveIntId(c.req.param("id"));
  if (!id) {
    return c.json({ error: "Identificador de sesión no válido.", code: "INVALID_ID" }, 400);
  }

  const json = await c.req.json().catch(() => null);
  const parsed = sessionBodySchema.safeParse(json);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? "Datos de sesión no válidos.", code: "VALIDATION_ERROR" },
      400,
    );
  }

  const dist = parseDistanceField(parsed.data.distanceKm);
  if (!dist.ok) {
    return c.json({ error: dist.message, code: "INVALID_DISTANCE" }, 400);
  }

  const db = c.env.DB;
  const existing = await db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .bind(id)
    .first<{
      id: number;
      session_date: string;
      distance_m: number;
      activity_type: "run" | "walk";
      note: string | null;
      leg_id: number | null;
      locked: number;
      created_at: string;
      updated_at: string;
    }>();

  if (!existing) {
    return c.json({ error: "La sesión indicada no existe.", code: "NOT_FOUND" }, 404);
  }

  if (existing.locked === 1) {
    return c.json(
      {
        error: "Esta sesión pertenece a un tramo completado y no se puede modificar.",
        code: "SESSION_LOCKED",
      },
      403,
    );
  }

  const note = parsed.data.note ? parsed.data.note.trim() || null : null;
  const nowIso = new Date().toISOString();
  const activeLeg = existing.leg_id ? await getActiveLegRow(db) : null;
  const isOnActiveLeg = Boolean(activeLeg && existing.leg_id === activeLeg.id);

  if (isOnActiveLeg && activeLeg) {
    const legSessions = await getSessionsForLeg(db, activeLeg.id);
    const simulated = legSessions.map((s) =>
      s.id === id
        ? {
            id: s.id,
            sessionDate: parsed.data.sessionDate,
            distanceM: dist.meters,
            activityType: parsed.data.activityType,
            createdAt: s.created_at,
          }
        : toProgressInput(s),
    );
    const evalRes = evaluateLegCompletion(
      activeLeg.distance_m,
      activeLeg.carryover_in_m,
      simulated,
      parsed.data.sessionDate,
    );

    if (evalRes.completed && !parsed.data.confirmAutoComplete) {
      return c.json(
        buildAutoCompleteError({
          currentProgressM: evalRes.totalCandidateM,
          newDistanceM: activeLeg.distance_m,
          surplusM: evalRes.carryoverOutM,
          destinationShortName: activeLeg.destination_short_name,
        }),
        409,
      );
    }

    await db
      .prepare(
        `UPDATE sessions
         SET session_date = ?, distance_m = ?, activity_type = ?, note = ?, updated_at = ?
         WHERE id = ? AND locked = 0`,
      )
      .bind(parsed.data.sessionDate, dist.meters, parsed.data.activityType, note, nowIso, id)
      .run();

    let celebration = undefined;
    if (evalRes.completed) {
      const completionStmts = buildCompletionStatements({
        db,
        legId: activeLeg.id,
        destinationName: activeLeg.destination_name,
        destinationShortName: activeLeg.destination_short_name,
        destinationLat: activeLeg.destination_lat,
        destinationLng: activeLeg.destination_lng,
        completedAt: evalRes.completedAt ?? parsed.data.sessionDate,
        carryoverOutM: evalRes.carryoverOutM,
        lockedSessionIds: evalRes.lockedSessionIds,
        releasedSessionIds: evalRes.releasedSessionIds,
        nowIso,
      });
      await db.batch(completionStmts);
      celebration = buildCelebrationPayload(
        activeLeg,
        evalRes.completedAt ?? parsed.data.sessionDate,
        evalRes.carryoverOutM,
        evalRes.releasedSessionIds.length,
      );
    } else {
      const journey = await getJourneyRow(db);
      const pos = await recalculateActiveLegPosition({
        db,
        activeLeg,
        progressM: evalRes.totalCandidateM,
        journey,
      });
      await db
        .prepare(
          `UPDATE journey_state
           SET current_lat = ?,
               current_lng = ?,
               current_place_label = ?,
               current_place_geocoded_lat = ?,
               current_place_geocoded_lng = ?,
               updated_at = ?
           WHERE id = 1`,
        )
        .bind(pos.lat, pos.lng, pos.label, pos.geocodedLat, pos.geocodedLng, nowIso)
        .run();
    }

    const updatedSession = await db
      .prepare("SELECT * FROM sessions WHERE id = ?")
      .bind(id)
      .first<typeof existing>();
    const state = await loadAppState(db);
    return c.json({
      session: updatedSession ? mapSessionRow(updatedSession) : null,
      state,
      ...(celebration ? { celebration } : {}),
    });
  }

  // Sesión pendiente (sin tramo asignado)
  await db
    .prepare(
      `UPDATE sessions
       SET session_date = ?, distance_m = ?, activity_type = ?, note = ?, updated_at = ?
       WHERE id = ? AND locked = 0`,
    )
    .bind(parsed.data.sessionDate, dist.meters, parsed.data.activityType, note, nowIso, id)
    .run();

  const updatedSession = await db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .bind(id)
    .first<typeof existing>();
  const state = await loadAppState(db);
  return c.json({
    session: updatedSession ? mapSessionRow(updatedSession) : null,
    state,
  });
});

app.delete("/api/sessions/:id", async (c) => {
  const id = parsePositiveIntId(c.req.param("id"));
  if (!id) {
    return c.json({ error: "Identificador de sesión no válido.", code: "INVALID_ID" }, 400);
  }

  const db = c.env.DB;
  const existing = await db
    .prepare("SELECT id, leg_id, locked FROM sessions WHERE id = ?")
    .bind(id)
    .first<{ id: number; leg_id: number | null; locked: number }>();

  if (!existing) {
    return c.json({ error: "La sesión indicada no existe.", code: "NOT_FOUND" }, 404);
  }

  if (existing.locked === 1) {
    return c.json(
      {
        error: "Esta sesión pertenece a un tramo completado y no se puede eliminar.",
        code: "SESSION_LOCKED",
      },
      403,
    );
  }

  await db.prepare("DELETE FROM sessions WHERE id = ? AND locked = 0").bind(id).run();

  if (existing.leg_id) {
    const activeLeg = await getActiveLegRow(db);
    if (activeLeg && activeLeg.id === existing.leg_id) {
      const remainingSessions = await getSessionsForLeg(db, activeLeg.id);
      const progressM =
        activeLeg.carryover_in_m + remainingSessions.reduce((sum, s) => sum + s.distance_m, 0);
      const journey = await getJourneyRow(db);
      const pos = await recalculateActiveLegPosition({
        db,
        activeLeg,
        progressM,
        journey,
      });
      await db
        .prepare(
          `UPDATE journey_state
           SET current_lat = ?,
               current_lng = ?,
               current_place_label = ?,
               current_place_geocoded_lat = ?,
               current_place_geocoded_lng = ?,
               updated_at = ?
           WHERE id = 1`,
        )
        .bind(pos.lat, pos.lng, pos.label, pos.geocodedLat, pos.geocodedLng, new Date().toISOString())
        .run();
    }
  }

  const state = await loadAppState(db);
  return c.json({ state });
});

app.get("/api/export", async (c) => {
  const backup = await buildExportBackup(c.env.DB);
  const filename = `recorrido-virtual-backup-${todayIsoDate()}.json`;
  return new Response(JSON.stringify(backup, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
});

app.post("/api/reset", async (c) => {
  const customHeader = c.req.header(RESET_HEADER_NAME);
  if (customHeader !== RESET_HEADER_VALUE) {
    return c.json(
      {
        error: "Falta la cabecera de seguridad requerida para el reinicio total.",
        code: "MISSING_RESET_HEADER",
      },
      403,
    );
  }

  const originHeader = c.req.header("Origin");
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host;
      const requestHost = new URL(c.req.url).host;
      if (originHost !== requestHost) {
        return c.json(
          { error: "Origen de la petición no permitido.", code: "INVALID_ORIGIN" },
          403,
        );
      }
    } catch {
      return c.json({ error: "Origen no válido.", code: "INVALID_ORIGIN" }, 403);
    }
  }

  const json = await c.req.json().catch(() => null);
  const parsed = resetSchema.safeParse(json);
  if (!parsed.success || parsed.data.confirmation !== RESET_CONFIRMATION_WORD) {
    return c.json(
      {
        error: `Para confirmar el reinicio debes escribir exactamente ${RESET_CONFIRMATION_WORD}.`,
        code: "INVALID_CONFIRMATION",
      },
      400,
    );
  }

  await executeAtomicReset(c.env.DB);
  const state = await loadAppState(c.env.DB);
  return c.json({ state });
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<WorkerEnv>;
