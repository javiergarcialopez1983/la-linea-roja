# Recorrido virtual · La Línea Roja

Aplicación web privada (PWA instalable en móvil y ordenador, 100 % en español de España) para seguir tus kilómetros corriendo o andando sobre carreteras reales desde **Calle Mario Benedetti, 9, Illescas, Toledo** hasta cualquier destino del mundo.

## Stack

- **Frontend / PWA:** React 19 + Vite 6 + TypeScript + Tailwind CSS v4 + Leaflet + `vite-plugin-pwa`
- **Backend API:** Cloudflare Workers + Static Assets + Hono + Zod 4.5+
- **Base de datos:** Cloudflare D1 (`la-linea-roja-db`) con *triggers* SQLite de inmutabilidad
- **Seguridad:** Cloudflare Access (Zero Trust, Google OAuth, sesión de 1 mes) + validación RS256 JWKS del JWT `Cf-Access-Jwt-Assertion` en el Worker
- **Cartografía y rutas:** Esri World Light Gray (mapa claro editorial sin API key) con selector y fallback automático a OpenStreetMap, Nominatim (proxy con caché y fallback Photon) y OSRM en cascada (`routing.openstreetmap.de` → `router.project-osrm.org`, más soporte opcional para `ORS_API_KEY`)
- **URL prevista:** `https://la-linea-roja.javier-garcia-lopez.workers.dev` (`preview_urls: false`)

## Punto de partida inicial verificado

Verificado en **IGN CartoCiudad** y **Dirección General del Catastro** (`9346101VK2494N`) para **Calle Mario Benedetti, 9, 45200 Illescas (Toledo)**:

- Latitud: `40.146691`
- Longitud: `-3.830631`

## Comandos principales

```bash
npm install
npm run cf-typegen          # Genera worker-configuration.d.ts
npm run db:migrate:local    # Aplica migrations/0001_initial_schema.sql en D1 local
npm run typecheck           # Comprobación estricta de TypeScript
npm run test:unit           # Pruebas unitarias puras (dominio en metros)
npm run test:integration    # Pruebas de integración en runtime Workers + D1 local
npm run build               # Compila SPA + Service Worker PWA en dist/
```

## Desarrollo local

1. Copia `.dev.vars.example` a `.dev.vars` y configura `DEV_AUTH_BYPASS_EMAIL="tu-correo@gmail.com"` (solo funciona en `localhost` / `127.0.0.1` y cuando `CF_ACCESS_AUD` está vacío).
2. Aplica la migración local: `npm run db:migrate:local`.
3. Arranca el Worker + assets: `npm run build && npm run dev:worker`.
   Para recarga en caliente de Vite, abre otra terminal y ejecuta `npm run dev` (reenvía `/api/*` a `http://127.0.0.1:8787`).

## Despliegue en Cloudflare

1. Crear base de datos D1 `la-linea-roja-db`:
   ```bash
   npx wrangler d1 create la-linea-roja-db
   ```
   Actualiza el `database_id` en `wrangler.jsonc`.
2. Aplicar migración remota:
   ```bash
   npx wrangler d1 migrations apply la-linea-roja-db --remote
   ```
3. Desplegar el Worker (`preview_urls: false`):
   ```bash
   npm run deploy
   ```
4. Activar **Zero Trust (plan gratuito)** en https://one.dash.cloudflare.com/, elegir tu **Team Domain**, configurar **Google OAuth** y activar **Cloudflare Access** sobre el Worker `la-linea-roja.javier-garcia-lopez.workers.dev` con duración de sesión de **1 mes** y política **Allow** solo para tu correo.
5. Cargar los secretos en Cloudflare (nunca en el repo ni en el chat):
   ```bash
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
   npx wrangler secret put CF_ACCESS_AUD
   npx wrangler secret put ALLOWED_EMAIL
   ```