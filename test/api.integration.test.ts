import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_ORIGIN, RESET_HEADER_NAME, RESET_HEADER_VALUE } from "../src/shared/constants";
import { encodePolyline } from "../src/shared/progress";
import type { WorkerEnv } from "../src/worker/env";
import { app } from "../src/worker/index";

const TEAM_DOMAIN = "test-team.cloudflareaccess.com";
const AUD = "test-audience-tag-123";
const ALLOWED_EMAIL = "javier.garcia.lopez@gmail.com";
const KID = "test-key-1";

let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid: string; alg: string; use: string };

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signJwt(
  claims: Record<string, unknown>,
  key: CryptoKey = privateKey,
  kid: string = KID,
): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const payload = base64UrlEncode(JSON.stringify(claims));
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const signature = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    data,
  );
  return `${header}.${payload}.${base64UrlEncode(new Uint8Array(signature))}`;
}

function makeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ...(env as unknown as WorkerEnv),
    CF_ACCESS_AUD: AUD,
    CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    ALLOWED_EMAIL,
    ...overrides,
  };
}

async function validToken(email: string = ALLOWED_EMAIL, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    aud: [AUD],
    iss: `https://${TEAM_DOMAIN}`,
    exp: now + 3600,
    nbf: now - 10,
    email,
    ...overrides,
  });
}

async function resetDbDirect() {
  await env.DB.batch([
    env.DB.prepare("UPDATE journey_state SET reset_in_progress = 1, active_leg_id = NULL WHERE id = 1"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM legs"),
    env.DB.prepare(
      `UPDATE journey_state
       SET initial_origin_name = ?, initial_origin_lat = ?, initial_origin_lng = ?,
           current_origin_name = ?, current_origin_lat = ?, current_origin_lng = ?,
           active_leg_id = NULL, unassigned_carryover_m = 0,
           current_lat = ?, current_lng = ?, current_place_label = ?,
           current_place_geocoded_lat = NULL, current_place_geocoded_lng = NULL,
           reset_in_progress = 0, updated_at = ?
       WHERE id = 1`,
    ).bind(
      INITIAL_ORIGIN.name,
      INITIAL_ORIGIN.lat,
      INITIAL_ORIGIN.lng,
      INITIAL_ORIGIN.name,
      INITIAL_ORIGIN.lat,
      INITIAL_ORIGIN.lng,
      INITIAL_ORIGIN.lat,
      INITIAL_ORIGIN.lng,
      INITIAL_ORIGIN.placeLabel,
      new Date().toISOString(),
    ),
  ]);
}

const samplePolyline = encodePolyline([
  [40.14669, -3.83063],
  [40.18, -3.81],
  [40.23, -3.79],
]);

beforeAll(async () => {
  const kp = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  privateKey = kp.privateKey;
  const exported = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
  publicJwk = { ...exported, kid: KID, alg: "RS256", use: "sig" };
});

beforeEach(async () => {
  await resetDbDirect();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/cdn-cgi/access/certs")) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("routing.openstreetmap.de")) {
      return new Response(
        JSON.stringify({ code: "Ok", routes: [{ distance: 10000, geometry: samplePolyline }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("nominatim.openstreetmap.org/reverse")) {
      return new Response(
        JSON.stringify({ address: { town: "Parla" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("Not found", { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Seguridad JWT de Cloudflare Access", () => {
  it("rechaza peticiones sin token con 401", async () => {
    const res = await app.request("https://la-linea-roja.javier-garcia-lopez.workers.dev/api/state", {}, makeEnv());
    expect(res.status).toBe(401);
  });

  it("rechaza con 503 si faltan secretos configurados", async () => {
    const res = await app.request(
      "https://la-linea-roja.javier-garcia-lopez.workers.dev/api/state",
      {},
      makeEnv({ CF_ACCESS_AUD: undefined }),
    );
    expect(res.status).toBe(503);
  });

  it("rechaza token con firma inválida", async () => {
    const otherKp = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const now = Math.floor(Date.now() / 1000);
    const badJwt = await signJwt(
      { aud: [AUD], iss: `https://${TEAM_DOMAIN}`, exp: now + 3600, email: ALLOWED_EMAIL },
      otherKp.privateKey,
    );
    const res = await app.request(
      "https://la-linea-roja.javier-garcia-lopez.workers.dev/api/state",
      { headers: { "Cf-Access-Jwt-Assertion": badJwt } },
      makeEnv(),
    );
    expect(res.status).toBe(401);
  });

  it("rechaza token con AUD incorrecto o expirado o correo distinto", async () => {
    const wrongAud = await validToken(ALLOWED_EMAIL, { aud: ["otro-aud"] });
    expect(
      (await app.request("https://app.workers.dev/api/state", { headers: { "Cf-Access-Jwt-Assertion": wrongAud } }, makeEnv())).status,
    ).toBe(403);

    const expired = await validToken(ALLOWED_EMAIL, { exp: Math.floor(Date.now() / 1000) - 120 });
    expect(
      (await app.request("https://app.workers.dev/api/state", { headers: { "Cf-Access-Jwt-Assertion": expired } }, makeEnv())).status,
    ).toBe(401);

    const wrongEmail = await validToken("intruso@gmail.com");
    expect(
      (await app.request("https://app.workers.dev/api/state", { headers: { "Cf-Access-Jwt-Assertion": wrongEmail } }, makeEnv())).status,
    ).toBe(403);
  });

  it("permite acceso con token válido y devuelve el origen exacto en Illescas", async () => {
    const jwt = await validToken();
    const res = await app.request(
      "https://la-linea-roja.javier-garcia-lopez.workers.dev/api/state",
      { headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      journey: { initialOriginName: string; initialOriginLat: number; initialOriginLng: number };
      stats: { totalKm: number; completedCount: number };
    };
    expect(data.journey.initialOriginName).toBe("Calle Mario Benedetti, 9, Illescas, Toledo");
    expect(data.journey.initialOriginLat).toBeCloseTo(40.146691, 6);
    expect(data.journey.initialOriginLng).toBeCloseTo(-3.830631, 6);
    expect(data.stats.totalKm).toBe(0);
    expect(data.stats.completedCount).toBe(0);
  });
});

describe("Rutas, sesiones, inmutabilidad y triggers D1", () => {
  it("usa fallback de OSRM Demo si FOSSGIS falla y devuelve 422 en NoRoute sin crear tramo", async () => {
    const jwt = await validToken();
    let callCount = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
      }
      if (url.includes("routing.openstreetmap.de")) {
        callCount += 1;
        return new Response("down", { status: 503 });
      }
      if (url.includes("router.project-osrm.org")) {
        callCount += 1;
        return new Response(
          JSON.stringify({ code: "Ok", routes: [{ distance: 12000, geometry: samplePolyline }] }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const okRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
        body: JSON.stringify({
          destinationName: "Parla, Madrid, España",
          destinationShortName: "Parla",
          lat: 40.2361,
          lng: -3.7675,
        }),
      },
      makeEnv(),
    );
    expect(okRes.status).toBe(201);
    const body = (await okRes.json()) as { state: { activeLeg: { routeProvider: string; distanceM: number } } };
    expect(callCount).toBe(2);
    expect(body.state.activeLeg.routeProvider).toBe("osrm-demo");
    expect(body.state.activeLeg.distanceM).toBe(12000);

    // Ahora probar NoRoute en un reset limpio
    await resetDbDirect();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: "NoRoute", routes: [] }), { status: 400 });
    });

    const noRouteRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
        body: JSON.stringify({
          destinationName: "Nueva York, EE. UU.",
          destinationShortName: "Nueva York",
          lat: 40.7128,
          lng: -74.006,
        }),
      },
      makeEnv(),
    );
    expect(noRouteRes.status).toBe(422);
    const legsCount = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM legs").first<{ cnt: number }>();
    expect(legsCount?.cnt).toBe(0);
  });

  it("completa un tramo, bloquea sesiones en API (403) y en triggers SQLite, exporta y reinicia atómicamente", async () => {
    const jwt = await validToken();
    const authHeaders = { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" };

    // 1. Fijar destino de 10 km
    const legRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          destinationName: "Yuncos, Toledo, España",
          destinationShortName: "Yuncos",
          lat: 40.0869,
          lng: -3.8736,
        }),
      },
      makeEnv(),
    );
    expect(legRes.status).toBe(201);

    // 2. Registrar sesión de 6 km (progreso parcial)
    const s1 = await app.request(
      "https://app.workers.dev/api/sessions",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ sessionDate: "2026-05-01", distanceKm: "6,0", activityType: "run", note: "Trote suave" }),
      },
      makeEnv(),
    );
    expect(s1.status).toBe(201);
    const s1Body = (await s1.json()) as { session: { id: number }; state: { activeLeg: { progressM: number } } };
    expect(s1Body.state.activeLeg.progressM).toBe(6000);

    // 3. Registrar sesión de 5,5 km -> completa tramo con 1,5 km sobrantes
    const s2 = await app.request(
      "https://app.workers.dev/api/sessions",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ sessionDate: "2026-05-03", distanceKm: 5.5, activityType: "walk" }),
      },
      makeEnv(),
    );
    expect(s2.status).toBe(201);
    const s2Body = (await s2.json()) as {
      celebration?: { surplusM: number; leg: { completedAt: string } };
      state: { activeLeg: null; completedLegs: Array<{ id: number }>; journey: { unassignedCarryoverM: number } };
    };
    expect(s2Body.celebration?.surplusM).toBe(1500);
    expect(s2Body.celebration?.leg.completedAt).toBe("2026-05-03");
    expect(s2Body.state.activeLeg).toBeNull();
    expect(s2Body.state.completedLegs).toHaveLength(1);
    expect(s2Body.state.journey.unassignedCarryoverM).toBe(1500);

    // 4. API bloquea editar/borrar sesión bloqueada con 403
    const editLocked = await app.request(
      `https://app.workers.dev/api/sessions/${s1Body.session.id}`,
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ sessionDate: "2026-05-01", distanceKm: 1, activityType: "run" }),
      },
      makeEnv(),
    );
    expect(editLocked.status).toBe(403);

    const deleteLocked = await app.request(
      `https://app.workers.dev/api/sessions/${s1Body.session.id}`,
      { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(deleteLocked.status).toBe(403);

    // 5. Triggers SQLite rechazan UPDATE y DELETE directos
    await expect(
      env.DB.prepare("UPDATE sessions SET distance_m = 100 WHERE id = ?").bind(s1Body.session.id).run(),
    ).rejects.toThrow();
    await expect(
      env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(s1Body.session.id).run(),
    ).rejects.toThrow();
    const legId = s2Body.state.completedLegs[0].id;
    await expect(
      env.DB.prepare("UPDATE legs SET distance_m = 100 WHERE id = ?").bind(legId).run(),
    ).rejects.toThrow();
    await expect(
      env.DB.prepare("DELETE FROM legs WHERE id = ?").bind(legId).run(),
    ).rejects.toThrow();

    // 6. Exportación JSON completa
    const exportRes = await app.request(
      "https://app.workers.dev/api/export",
      { headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("Content-Disposition")).toContain("attachment;");
    const backup = (await exportRes.json()) as { legs: unknown[]; sessions: unknown[] };
    expect(backup.legs).toHaveLength(1);
    expect(backup.sessions).toHaveLength(2);

    // 7. Reset protegido contra llamadas inválidas
    const resetNoHeader = await app.request(
      "https://app.workers.dev/api/reset",
      { method: "POST", headers: authHeaders, body: JSON.stringify({ confirmation: "REINICIAR" }) },
      makeEnv(),
    );
    expect(resetNoHeader.status).toBe(403);

    const resetWrongWord = await app.request(
      "https://app.workers.dev/api/reset",
      {
        method: "POST",
        headers: { ...authHeaders, [RESET_HEADER_NAME]: RESET_HEADER_VALUE },
        body: JSON.stringify({ confirmation: "borrar" }),
      },
      makeEnv(),
    );
    expect(resetWrongWord.status).toBe(400);

    // 8. Reset válido borra todo y restaura Illescas a 0 km
    const resetOk = await app.request(
      "https://app.workers.dev/api/reset",
      {
        method: "POST",
        headers: { ...authHeaders, [RESET_HEADER_NAME]: RESET_HEADER_VALUE },
        body: JSON.stringify({ confirmation: "REINICIAR" }),
      },
      makeEnv(),
    );
    expect(resetOk.status).toBe(200);
    const resetData = (await resetOk.json()) as {
      state: {
        stats: { totalMeters: number; totalSessions: number; completedCount: number };
        journey: { initialOriginLat: number; initialOriginLng: number; unassignedCarryoverM: number };
      };
    };
    expect(resetData.state.stats.totalMeters).toBe(0);
    expect(resetData.state.stats.totalSessions).toBe(0);
    expect(resetData.state.stats.completedCount).toBe(0);
    expect(resetData.state.journey.unassignedCarryoverM).toBe(0);
    expect(resetData.state.journey.initialOriginLat).toBeCloseTo(40.146691, 6);
    expect(resetData.state.journey.initialOriginLng).toBeCloseTo(-3.830631, 6);
  });

  it("permite editar/borrar sesiones abiertas, eliminar destino conservando km y acortar destino con confirmación 409", async () => {
    const jwt = await validToken();
    const authHeaders = { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" };

    // 1. Fijar destino de 20 km
    let routeDistance = 20000;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
      }
      if (url.includes("routing.openstreetmap.de")) {
        return new Response(
          JSON.stringify({ code: "Ok", routes: [{ distance: routeDistance, geometry: samplePolyline }] }),
          { status: 200 },
        );
      }
      if (url.includes("nominatim.openstreetmap.org/reverse")) {
        return new Response(JSON.stringify({ address: { town: "Yuncos" } }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const createLegRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          destinationName: "Toledo, España",
          destinationShortName: "Toledo",
          lat: 39.8628,
          lng: -4.0273,
        }),
      },
      makeEnv(),
    );
    expect(createLegRes.status).toBe(201);

    // 2. Registrar 3 sesiones abiertas: 6 km (día 1), 5 km (día 2), 4 km (día 4)
    const s1 = (await (
      await app.request(
        "https://app.workers.dev/api/sessions",
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ sessionDate: "2026-06-01", distanceKm: 6, activityType: "run" }),
        },
        makeEnv(),
      )
    ).json()) as { session: { id: number } };

    const s2 = (await (
      await app.request(
        "https://app.workers.dev/api/sessions",
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ sessionDate: "2026-06-02", distanceKm: 5, activityType: "walk" }),
        },
        makeEnv(),
      )
    ).json()) as { session: { id: number } };

    const s3 = (await (
      await app.request(
        "https://app.workers.dev/api/sessions",
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ sessionDate: "2026-06-04", distanceKm: 4, activityType: "run" }),
        },
        makeEnv(),
      )
    ).json()) as { session: { id: number } };

    // 3. Editar s1 (6 -> 7 km) y comprobar recálculo (7 + 5 + 4 = 16 km)
    const editRes = await app.request(
      `https://app.workers.dev/api/sessions/${s1.session.id}`,
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ sessionDate: "2026-06-01", distanceKm: 7, activityType: "run" }),
      },
      makeEnv(),
    );
    expect(editRes.status).toBe(200);
    const editBody = (await editRes.json()) as { state: { activeLeg: { progressM: number } } };
    expect(editBody.state.activeLeg.progressM).toBe(16000);

    // 4. Eliminar destino actual conservando los 16 km como pendientes
    const delLegRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(delLegRes.status).toBe(200);
    const delLegBody = (await delLegRes.json()) as {
      state: { activeLeg: null; pendingSessions: unknown[]; stats: { unassignedAvailableM: number; totalMeters: number } };
    };
    expect(delLegBody.state.activeLeg).toBeNull();
    expect(delLegBody.state.pendingSessions).toHaveLength(3);
    expect(delLegBody.state.stats.unassignedAvailableM).toBe(16000);
    expect(delLegBody.state.stats.totalMeters).toBe(16000);

    // 5. Fijar nuevo destino de 25 km (adopta las 3 sesiones -> progreso 16 km)
    routeDistance = 25000;
    const reLegRes = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          destinationName: "Aranjuez, Madrid, España",
          destinationShortName: "Aranjuez",
          lat: 40.031,
          lng: -3.6025,
        }),
      },
      makeEnv(),
    );
    expect(reLegRes.status).toBe(201);

    // 6. Acortar destino a 10 km -> 409 sin confirmación (s1=7 + s2=5 = 12 >= 10, libera s3=4!)
    routeDistance = 10000;
    const shortenPreview = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          destinationName: "Yuncos, Toledo, España",
          destinationShortName: "Yuncos",
          lat: 40.0869,
          lng: -3.8736,
        }),
      },
      makeEnv(),
    );
    expect(shortenPreview.status).toBe(409);
    const previewBody = (await shortenPreview.json()) as { requiresConfirmation: boolean; surplusKm: number };
    expect(previewBody.requiresConfirmation).toBe(true);
    expect(previewBody.surplusKm).toBe(2);

    // 7. Confirmar acortamiento -> completa Yuncos con s1+s2 bloqueadas, sobrante 2 km y libera s3 (4 km)
    const shortenConfirm = await app.request(
      "https://app.workers.dev/api/legs/current",
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          destinationName: "Yuncos, Toledo, España",
          destinationShortName: "Yuncos",
          lat: 40.0869,
          lng: -3.8736,
          confirmAutoComplete: true,
        }),
      },
      makeEnv(),
    );
    expect(shortenConfirm.status).toBe(200);
    const confirmBody = (await shortenConfirm.json()) as {
      celebration: { surplusM: number; releasedSessionsCount: number; leg: { completedAt: string } };
      state: {
        activeLeg: null;
        pendingSessions: Array<{ id: number; locked: boolean }>;
        journey: { unassignedCarryoverM: number };
      };
    };
    expect(confirmBody.celebration.leg.completedAt).toBe("2026-06-02");
    expect(confirmBody.celebration.surplusM).toBe(2000);
    expect(confirmBody.celebration.releasedSessionsCount).toBe(1);
    expect(confirmBody.state.journey.unassignedCarryoverM).toBe(2000);
    expect(confirmBody.state.pendingSessions).toHaveLength(1);
    expect(confirmBody.state.pendingSessions[0].id).toBe(s3.session.id);
    expect(confirmBody.state.pendingSessions[0].locked).toBe(false);

    // 8. Verificar que s2 quedó bloqueada y s3 se puede borrar porque quedó libre
    const delS2 = await app.request(
      `https://app.workers.dev/api/sessions/${s2.session.id}`,
      { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(delS2.status).toBe(403);

    const delS3 = await app.request(
      `https://app.workers.dev/api/sessions/${s3.session.id}`,
      { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": jwt } },
      makeEnv(),
    );
    expect(delS3.status).toBe(200);
  });
});
