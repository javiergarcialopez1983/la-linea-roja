import type { Context, MiddlewareHandler } from "hono";
import type { AuthVariables, WorkerEnv } from "./env";

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface AccessJwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface JwksResponse {
  keys?: JwkKey[];
}

const JWKS_CACHE_TTL_SECONDS = 3600;
const CLOCK_SKEW_SECONDS = 30;

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    Math.ceil(input.length / 4) * 4,
    "=",
  );
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJsonBase64Url<T>(segment: string): T {
  const bytes = base64UrlDecode(segment);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

function normalizeTeamDomain(domain: string): string {
  return domain.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function isLocalhostRequest(requestUrl: string): boolean {
  try {
    const hostname = new URL(requestUrl).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

async function constantTimeEqualEmail(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a.trim().toLowerCase())),
    crypto.subtle.digest("SHA-256", encoder.encode(b.trim().toLowerCase())),
  ]);
  const subtleWithTiming = crypto.subtle as SubtleCrypto & {
    timingSafeEqual(a: ArrayBuffer | ArrayBufferView, b: ArrayBuffer | ArrayBufferView): boolean;
  };
  return subtleWithTiming.timingSafeEqual(hashA, hashB);
}

async function fetchJwksKeys(teamDomain: string, skipCache = false): Promise<JwkKey[]> {
  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = new Request(certsUrl, { method: "GET" });

  if (!skipCache && cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const data = (await cached.json()) as JwksResponse;
      if (Array.isArray(data.keys) && data.keys.length > 0) {
        return data.keys;
      }
    }
  }

  const response = await fetch(certsUrl, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`No se pudieron descargar las claves públicas JWKS (HTTP ${response.status}).`);
  }

  const bodyText = await response.text();
  const data = JSON.parse(bodyText) as JwksResponse;
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error("La respuesta JWKS de Cloudflare Access no contiene claves válidas.");
  }

  if (cache) {
    const toCache = new Response(bodyText, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${JWKS_CACHE_TTL_SECONDS}`,
      },
    });
    await cache.put(cacheKey, toCache);
  }

  return data.keys;
}

async function verifyAccessJwtSignature(
  token: string,
  teamDomain: string,
): Promise<AccessJwtPayload> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Formato JWT inválido.");
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = parseJsonBase64Url<JwtHeader>(headerB64);
  if (header.alg !== "RS256") {
    throw new Error("Algoritmo JWT no admitido.");
  }

  let keys = await fetchJwksKeys(teamDomain, false);
  let matchedKey = header.kid ? keys.find((k) => k.kid === header.kid) : keys[0];

  if (!matchedKey && header.kid) {
    keys = await fetchJwksKeys(teamDomain, true);
    matchedKey = keys.find((k) => k.kid === header.kid);
  }

  if (!matchedKey) {
    throw new Error("Clave pública del token no encontrada en JWKS.");
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    matchedKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlDecode(signatureB64);
  const valid = await crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    cryptoKey,
    signature,
    signedData,
  );

  if (!valid) {
    throw new Error("Firma JWT no válida.");
  }

  return parseJsonBase64Url<AccessJwtPayload>(payloadB64);
}

function logAuthEvent(level: "info" | "error", message: string, extra: Record<string, unknown> = {}) {
  const payload = JSON.stringify({ scope: "auth", message, ...extra });
  if (level === "error") {
    console.error(payload);
  } else {
    console.log(payload);
  }
}

export function getAuthUserEmail(c: Context<{ Bindings: WorkerEnv; Variables: AuthVariables }>): string {
  return c.get("userEmail");
}

export const requireCloudflareAccess: MiddlewareHandler<{
  Bindings: WorkerEnv;
  Variables: AuthVariables;
}> = async (c, next) => {
  const env = c.env;

  // Bypass estrictamente local-only: jamás activo si hay CF_ACCESS_AUD o fuera de localhost/127.0.0.1
  if (env.DEV_AUTH_BYPASS_EMAIL && !env.CF_ACCESS_AUD && isLocalhostRequest(c.req.url)) {
    c.set("userEmail", env.DEV_AUTH_BYPASS_EMAIL.trim().toLowerCase());
    await next();
    return;
  }

  if (!env.CF_ACCESS_AUD || !env.CF_ACCESS_TEAM_DOMAIN || !env.ALLOWED_EMAIL) {
    logAuthEvent("error", "missing_access_secrets", {
      hasAud: Boolean(env.CF_ACCESS_AUD),
      hasTeamDomain: Boolean(env.CF_ACCESS_TEAM_DOMAIN),
      hasAllowedEmail: Boolean(env.ALLOWED_EMAIL),
    });
    return c.json(
      {
        error:
          "Falta configurar los secretos de seguridad de Cloudflare Access (CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, ALLOWED_EMAIL).",
        code: "AUTH_NOT_CONFIGURED",
      },
      503,
    );
  }

  const assertion = c.req.header("Cf-Access-Jwt-Assertion");
  if (!assertion) {
    return c.json(
      {
        error: "Acceso no autorizado. Falta el token de Cloudflare Access.",
        code: "MISSING_ACCESS_TOKEN",
      },
      401,
    );
  }

  const teamDomain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
  const expectedIssuer = `https://${teamDomain}`;
  const expectedAud = env.CF_ACCESS_AUD.trim();

  let payload: AccessJwtPayload;
  try {
    payload = await verifyAccessJwtSignature(assertion, teamDomain);
  } catch (err) {
    logAuthEvent("error", "jwt_verification_failed", {
      reason: err instanceof Error ? err.message : String(err),
      path: c.req.path,
    });
    return c.json(
      {
        error: "Sesión de Cloudflare Access no válida o verificable.",
        code: "INVALID_ACCESS_TOKEN",
      },
      401,
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_SECONDS < nowSec) {
    return c.json(
      {
        error: "Tu sesión ha caducado. Vuelve a iniciar sesión con Google.",
        code: "TOKEN_EXPIRED",
      },
      401,
    );
  }

  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_SECONDS > nowSec) {
    return c.json(
      {
        error: "El token de acceso aún no es válido.",
        code: "TOKEN_NOT_ACTIVE",
      },
      401,
    );
  }

  if (payload.iss !== expectedIssuer) {
    logAuthEvent("error", "invalid_issuer", { iss: payload.iss, expectedIssuer });
    return c.json(
      {
        error: "El emisor del token de acceso no coincide.",
        code: "INVALID_ISSUER",
      },
      403,
    );
  }

  const audList = Array.isArray(payload.aud)
    ? payload.aud
    : typeof payload.aud === "string"
      ? [payload.aud]
      : [];
  const audMatches = audList.includes(expectedAud);
  if (!audMatches) {
    logAuthEvent("error", "invalid_audience", { path: c.req.path });
    return c.json(
      {
        error: "La audiencia del token no corresponde a esta aplicación.",
        code: "INVALID_AUDIENCE",
      },
      403,
    );
  }

  if (!payload.email || typeof payload.email !== "string") {
    return c.json(
      {
        error: "El token de acceso no incluye correo electrónico.",
        code: "MISSING_EMAIL",
      },
      403,
    );
  }

  const allowed = await constantTimeEqualEmail(payload.email, env.ALLOWED_EMAIL);
  if (!allowed) {
    logAuthEvent("error", "forbidden_email", { path: c.req.path });
    return c.json(
      {
        error: "Esta cuenta de Google no tiene permiso para acceder a Recorrido virtual.",
        code: "FORBIDDEN_EMAIL",
      },
      403,
    );
  }

  c.set("userEmail", payload.email.trim().toLowerCase());
  await next();
};
