import { encodePolyline } from "../shared/progress";
import type { PlaceSearchResult } from "../shared/types";
import type { WorkerEnv } from "./env";

const NOMINATIM_USER_AGENT =
  "RecorridoVirtual/1.0 (+https://github.com/javiergarcialopez1983/la-linea-roja)";

export class GeoError extends Error {
  readonly code: "NO_ROAD_ROUTE" | "ROUTING_UNAVAILABLE" | "PLACES_UNAVAILABLE";
  readonly status: 422 | 503;

  constructor(
    code: "NO_ROAD_ROUTE" | "ROUTING_UNAVAILABLE" | "PLACES_UNAVAILABLE",
    message: string,
    status: 422 | 503,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface ComputedRoute {
  distanceM: number;
  polyline: string;
  provider: "osrm-fossgis" | "osrm-demo" | "ors";
}

interface NominatimSearchItem {
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    hamlet?: string;
    county?: string;
    province?: string;
    state?: string;
    country?: string;
  };
}

interface NominatimReverseItem {
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    suburb?: string;
    hamlet?: string;
    county?: string;
    state?: string;
    country?: string;
  };
  name?: string;
}

interface PhotonResponse {
  features?: Array<{
    geometry?: { coordinates?: [number, number] };
    properties?: {
      name?: string;
      city?: string;
      county?: string;
      state?: string;
      country?: string;
    };
  }>;
}

interface OsrmRouteResponse {
  code?: string;
  routes?: Array<{
    distance?: number;
    geometry?: string;
  }>;
}

interface OrsResponse {
  features?: Array<{
    properties?: { summary?: { distance?: number } };
    geometry?: { coordinates?: Array<[number, number]> };
  }>;
}

function getDefaultCache(): Cache | undefined {
  return typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
}

function buildShortNameAndSubtitle(item: NominatimSearchItem): {
  shortName: string;
  subtitle: string;
  displayName: string;
} {
  const addr = item.address ?? {};
  const primary =
    item.name?.trim() ||
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.hamlet ||
    (item.display_name?.split(",")[0]?.trim() ?? "Destino");

  const parts: string[] = [];
  const locality = addr.province || addr.county;
  if (locality && locality !== primary) parts.push(locality);
  if (addr.state && addr.state !== primary && addr.state !== locality) parts.push(addr.state);
  if (addr.country && addr.country !== primary) parts.push(addr.country);

  const subtitle = parts.join(", ") || item.display_name || primary;
  const displayName = parts.length > 0 ? `${primary}, ${subtitle}` : item.display_name || primary;

  return {
    shortName: primary,
    subtitle,
    displayName,
  };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function searchPlaces(rawQuery: string): Promise<PlaceSearchResult[]> {
  const query = rawQuery.trim();
  if (query.length < 2) {
    return [];
  }

  const cacheKeyUrl = `https://cache.la-linea-roja.internal/places/v1?q=${encodeURIComponent(
    query.toLowerCase(),
  )}`;
  const cache = getDefaultCache();
  const cacheKey = new Request(cacheKeyUrl, { method: "GET" });

  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      return (await hit.json()) as PlaceSearchResult[];
    }
  }

  let results: PlaceSearchResult[] | null = null;

  // 1. Principal: Nominatim (accept-language=es, User-Agent identificativo)
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "8");
    url.searchParams.set("accept-language", "es");
    url.searchParams.set("q", query);

    const response = await fetchWithTimeout(
      url.toString(),
      {
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
        },
      },
      6000,
    );

    if (response.ok) {
      const data = (await response.json()) as NominatimSearchItem[];
      results = data
        .map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const { shortName, subtitle, displayName } = buildShortNameAndSubtitle(item);
          return { displayName, shortName, subtitle, lat, lng };
        })
        .filter((x): x is PlaceSearchResult => x !== null);
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: "geo",
        message: "nominatim_search_failed",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  // 2. Respaldo opcional: Photon (Komoot)
  if (!results) {
    try {
      const photonUrl = new URL("https://photon.komoot.io/api/");
      photonUrl.searchParams.set("q", query);
      photonUrl.searchParams.set("limit", "8");
      photonUrl.searchParams.set("lang", "default");

      const response = await fetchWithTimeout(
        photonUrl.toString(),
        {
          headers: {
            "User-Agent": NOMINATIM_USER_AGENT,
            Accept: "application/json",
          },
        },
        6000,
      );

      if (response.ok) {
        const data = (await response.json()) as PhotonResponse;
        results = (data.features ?? [])
          .map((feature) => {
            const coords = feature.geometry?.coordinates;
            if (!coords || coords.length < 2) return null;
            const [lng, lat] = coords;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const props = feature.properties ?? {};
            const shortName = props.name || props.city || props.county || "Destino";
            const parts = [props.city, props.county, props.state, props.country].filter(
              (p): p is string => Boolean(p && p !== shortName),
            );
            const subtitle = [...new Set(parts)].join(", ") || shortName;
            const displayName = subtitle !== shortName ? `${shortName}, ${subtitle}` : shortName;
            return { displayName, shortName, subtitle, lat, lng };
          })
          .filter((x): x is PlaceSearchResult => x !== null);
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          scope: "geo",
          message: "photon_search_failed",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  if (!results) {
    throw new GeoError(
      "PLACES_UNAVAILABLE",
      "No se pudo conectar con el servicio de búsqueda de lugares. Inténtalo de nuevo en unos segundos.",
      503,
    );
  }

  if (cache && results.length > 0) {
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(results), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=86400",
        },
      }),
    );
  }

  return results;
}

export async function reverseGeocodePlace(lat: number, lng: number): Promise<string | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("zoom", "10");
    url.searchParams.set("accept-language", "es");
    url.searchParams.set("lat", String(lat));
    url.searchParams.set("lon", String(lng));

    const response = await fetchWithTimeout(
      url.toString(),
      {
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
        },
      },
      3500,
    );

    if (!response.ok) return null;
    const data = (await response.json()) as NominatimReverseItem;
    const addr = data.address ?? {};
    const place =
      addr.city ||
      addr.town ||
      addr.village ||
      addr.municipality ||
      addr.hamlet ||
      addr.suburb ||
      addr.county ||
      addr.state ||
      data.name;
    if (!place) return null;
    return `cerca de ${place}`;
  } catch {
    return null;
  }
}

async function queryOsrm(
  baseUrl: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
): Promise<{ status: "ok"; distanceM: number; polyline: string } | { status: "no_route" } | { status: "error" }> {
  const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  const url = `${baseUrl}/${coords}?overview=simplified&geometries=polyline`;

  try {
    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
        },
      },
      8000,
    );

    if (response.status === 400) {
      const errBody = (await response.json().catch(() => null)) as OsrmRouteResponse | null;
      if (errBody?.code === "NoRoute" || errBody?.code === "NoSegment") {
        return { status: "no_route" };
      }
      return { status: "error" };
    }

    if (!response.ok) {
      return { status: "error" };
    }

    const data = (await response.json()) as OsrmRouteResponse;
    if (data.code === "NoRoute" || data.code === "NoSegment") {
      return { status: "no_route" };
    }

    const route = data.routes?.[0];
    if (
      data.code !== "Ok" ||
      !route ||
      typeof route.distance !== "number" ||
      !Number.isFinite(route.distance) ||
      route.distance <= 0 ||
      typeof route.geometry !== "string" ||
      route.geometry.length === 0
    ) {
      return { status: "error" };
    }

    return {
      status: "ok",
      distanceM: Math.max(1, Math.round(route.distance)),
      polyline: route.geometry,
    };
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: "geo",
        message: "osrm_provider_failed",
        baseUrl,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return { status: "error" };
  }
}

async function queryOpenRouteService(
  apiKey: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
): Promise<ComputedRoute | null> {
  try {
    const url = "https://api.openrouteservice.org/v2/directions/driving-car/geojson";
    const response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          coordinates: [
            [origin.lng, origin.lat],
            [destination.lng, destination.lat],
          ],
        }),
      },
      9000,
    );

    if (!response.ok) return null;
    const data = (await response.json()) as OrsResponse;
    const feature = data.features?.[0];
    const distance = feature?.properties?.summary?.distance;
    const coords = feature?.geometry?.coordinates;
    if (typeof distance !== "number" || !Array.isArray(coords) || coords.length < 2) {
      return null;
    }

    // Convierte [lng, lat] -> [lat, lng] y simplifica ligeramente si fuera enorme
    const step = Math.max(1, Math.floor(coords.length / 800));
    const latLngs: [number, number][] = [];
    for (let i = 0; i < coords.length; i += step) {
      latLngs.push([coords[i][1], coords[i][0]]);
    }
    const last = coords[coords.length - 1];
    const lastPair: [number, number] = [last[1], last[0]];
    if (
      latLngs[latLngs.length - 1][0] !== lastPair[0] ||
      latLngs[latLngs.length - 1][1] !== lastPair[1]
    ) {
      latLngs.push(lastPair);
    }

    return {
      distanceM: Math.max(1, Math.round(distance)),
      polyline: encodePolyline(latLngs),
      provider: "ors",
    };
  } catch {
    return null;
  }
}

export async function computeRoadRoute(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  env: WorkerEnv,
): Promise<ComputedRoute> {
  let sawNoRoute = false;

  // 1. Principal: FOSSGIS OSRM
  const fossgis = await queryOsrm(
    "https://routing.openstreetmap.de/routed-car/route/v1/driving",
    origin,
    destination,
  );
  if (fossgis.status === "ok") {
    return { distanceM: fossgis.distanceM, polyline: fossgis.polyline, provider: "osrm-fossgis" };
  }
  if (fossgis.status === "no_route") sawNoRoute = true;

  // 2. Respaldo automático: OSRM Demo
  const demo = await queryOsrm(
    "https://router.project-osrm.org/route/v1/driving",
    origin,
    destination,
  );
  if (demo.status === "ok") {
    return { distanceM: demo.distanceM, polyline: demo.polyline, provider: "osrm-demo" };
  }
  if (demo.status === "no_route") sawNoRoute = true;

  // 3. Respaldo opcional con ORS_API_KEY
  if (env.ORS_API_KEY) {
    const ors = await queryOpenRouteService(env.ORS_API_KEY, origin, destination);
    if (ors) return ors;
  }

  if (sawNoRoute) {
    throw new GeoError(
      "NO_ROAD_ROUTE",
      "No existe una ruta por carretera (o ferry conectado) entre tu punto actual y ese destino. Prueba con otro lugar accesible por carretera.",
      422,
    );
  }

  throw new GeoError(
    "ROUTING_UNAVAILABLE",
    "Los servidores de cálculo de rutas no están disponibles en este momento. Pulsa «Reintentar» en unos segundos (no se ha trazado ninguna línea recta).",
    503,
  );
}
