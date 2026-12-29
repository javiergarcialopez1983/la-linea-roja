# Plan de arquitectura e implementación — «Recorrido virtual»

> [!IMPORTANT]
> **Estado del plan: APROBADO** (listo para iniciar la implementación en este repositorio `javiergarcialopez1983/la-linea-roja`).

---

## 1. Resumen de la solución

**«Recorrido virtual»** será una aplicación web privada (PWA instalable en móvil y PC, 100 % en español de España) alojada íntegramente en el plan gratuito de **Cloudflare** dentro de un único proyecto desplegado con **Cloudflare Workers + Static Assets** y persistencia en **Cloudflare D1** (SQLite).

- **Experiencia principal:** Un mapa interactivo ocupa el protagonismo visual. Muestra tu recorrido completado como una **línea roja intensa** siguiendo siempre carreteras reales desde **Illescas (Toledo, España)** hasta los sucesivos destinos que elijas por el mundo, un trazo gris discontinuo para el tramo pendiente, tu posición actual aproximada («cerca de …») y un **trofeo interactivo** en cada destino alcanzado.
- **Privacidad total:** Todo el acceso (interfaz y API) queda blindado en el borde por **Cloudflare Access (Zero Trust)** usando **Google** como único proveedor de identidad y permitiendo exclusivamente tu correo `[TU_EMAIL]`. Además, el backend valida criptográficamente el JWT de Cloudflare Access en cada petición a `/api/*` para que nunca se confíe en cabeceras falsificables.
- **Integridad histórica:** Cada tramo completado y todas las sesiones que contribuyeron a completarlo quedan **bloqueados e inmutables** en tres capas (interfaz, API y *triggers* de SQLite en D1). Solo el tramo en curso (o las sesiones pendientes sin destino asignado) puede modificarse. El **reinicio total** ofrece exportar antes una copia de seguridad completa en JSON y borra todo de forma atómica previa doble confirmación (`REINICIAR`).
- **Rendimiento en el plan gratuito:** Las geometrías de rutas se obtienen simplificadas en formato *Encoded Polyline* desde OSRM y se almacenan de forma compacta en D1. El cálculo fino de dibujo de la línea roja/gris se delega al navegador del cliente, manteniendo el consumo de CPU del Worker muy por debajo del límite de **10 ms** del plan gratuito.

---

## 2. Arquitectura completa

```text
+-------------------------------------------------------------------------+
|                   USUARIO (Móvil PWA / Navegador PC)                    |
|  React + Vite + TypeScript + Tailwind CSS + Leaflet + Service Worker    |
+------------------------------------+------------------------------------+
                                     | HTTPS (la-linea-roja.<subdominio>.workers.dev)
                                     v
+-------------------------------------------------------------------------+
|               CLOUDFLARE ACCESS / ZERO TRUST (Borde / Edge)             |
|  Activado en el Worker (workers.dev) | preview_urls: false              |
|  IdP: Google OAuth 2.0  |  Política: Allow SOLO [TU_EMAIL], Deny resto  |
|  Sesión: 1 mes          |  Inyecta cabecera Cf-Access-Jwt-Assertion     |
+--------------------+----------------------------------+-----------------+
                     |                                  |
    Assets estáticos | (HTML/JS/CSS/iconos)             | Peticiones /api/*
    (0 ms CPU, sin   |                                  | (run_worker_first)
     cuota Worker)   v                                  v
+---------------------------------+  +------------------------------------+
|  Cloudflare Workers Static      |  |  Cloudflare Worker (API en Hono)   |
|  Assets (SPA + PWA manifest)    |  |  1. Middleware Auth JWT (JWKS)     |
+---------------------------------+  |  2. Lógica de negocio y validación |
                                     |  3. Proxy/caché Nominatim y OSRM   |
                                     +--------+-----------------+---------+
                                              |                 |
                          Lectura/escritura   |                 | fetch() externo
                          SQL + transacciones |                 | (no consume CPU)
                                              v                 v
                     +------------------------+--+   +----------+-----------------+
                     |   Cloudflare D1 (SQLite)  |   | Servicios gratuitos OSM:   |
                     |  - journey_state          |   | - Nominatim (búsqueda y    |
                     |  - legs (polylines)       |   |   geocodificación inversa) |
                     |  - sessions (locked 0/1)  |   | - OSRM (rutas por carretera|
                     |  - triggers inmutabilidad |   |   con fallback automático) |
                     +---------------------------+   +----------------------------+
```

### Componentes clave

1. **Frontend (SPA + PWA):** React 19 + Vite + TypeScript + Tailwind CSS + `vite-plugin-pwa`. Compilado en `dist/` y servido directamente por Workers Static Assets.
2. **Backend (API):** Worker en TypeScript con **Hono** y validación de esquemas con **Zod** (mensajes en español). Se ejecuta en `/api/*` gracias a `run_worker_first: ["/api/*"]`.
3. **Base de datos:** **Cloudflare D1** (`la-linea-roja-db`) con migraciones SQL versionadas en `migrations/` y *triggers* que bloquean la modificación o borrado de tramos completados y sesiones bloqueadas.
4. **Seguridad:** Cloudflare Access activado directamente sobre `la-linea-roja.<subdominio>.workers.dev` (con `preview_urls: false`) + validación criptográfica RS256 del JWT `Cf-Access-Jwt-Assertion` en el Worker usando la Web Crypto API nativa (`crypto.subtle`) y caché de claves públicas JWKS.
5. **Cartografía y rutas:**
   - **Mapa:** Leaflet con teselas limpias de **CartoDB Voyager** (destaca mucho mejor la línea roja que el estilo saturado de OSM) y **OpenStreetMap estándar** como respaldo automático.
   - **Búsqueda de lugares y geocodificación inversa:** **Nominatim** a través de endpoints proxy en el Worker (permite enviar el `User-Agent` exigido por Nominatim, forzar `accept-language=es` y cachear resultados).
   - **Cálculo de rutas:** **OSRM** con perfil `driving` (carretera) y doble proveedor gratuito en cascada (sin caer nunca en líneas rectas).

---

## 3. Decisiones técnicas y alternativas descartadas

### 3.1. Cloudflare Workers con Static Assets vs. Cloudflare Pages + Pages Functions

| Criterio | Workers con Static Assets (Elegida) | Pages + Pages Functions (Descartada) |
| :--- | :--- | :--- |
| **Recomendación oficial de Cloudflare** | Plataforma recomendada para proyectos nuevos; desarrollo unificado. | En mantenimiento; Cloudflare dirige nuevos proyectos a Workers. |
| **Protección sin dominio propio (`workers.dev`)** | Permite desactivar `preview_urls: false` y activar **Cloudflare Access directamente sobre el Worker `workers.dev`** con un clic en *Settings → Domains & Routes*, protegiendo la URL principal sin dejar previews expuestas. | Genera URLs `*.pages.dev` y subdominios por *commit* que requieren reglas comodín y mantenimiento extra. |
| **Consumo en plan gratuito** | Los archivos estáticos servidos fuera de `run_worker_first` son gratuitos e ilimitados; solo `/api/*` consume peticiones del Worker. | Similar, pero con menor control fino de enrutado y configuración dividida. |
| **Testing y DX local** | `wrangler dev` + Vitest con `@cloudflare/vitest-pool-workers` ejecutan exactamente el mismo runtime y D1 local. | Configuración algo más fragmentada entre frontend y `_worker.js`/Functions. |

**Decisión:** **Cloudflare Workers con Static Assets**.

### 3.2. Leaflet vs. MapLibre GL JS

| Criterio | Leaflet (Elegida) | MapLibre GL JS (Descartada) |
| :--- | :--- | :--- |
| **Peso y rendimiento en móvil** | ~42 KB gzipped; funciona sin WebGL y nunca pierde contexto gráfico al volver de segundo plano en una PWA móvil. | ~220 KB gzipped; depende de WebGL y consume más batería/memoria en móviles modestos. |
| **Marcadores táctiles (trofeos)** | `L.divIcon` permite un botón HTML accesible de 44×44 px con el trofeo visual de 24–28 px centrado, sin interferir con el arrastre. | Requiere gestionar símbolos en *canvas* o marcadores DOM sincronizados con WebGL. |
| **Disponibilidad de mapas gratuitos sin API key** | Teselas raster de CartoDB Voyager / OSM sin clave ni tarjeta y con atribución simple. | Los servidores gratuitos públicos de teselas vectoriales sin clave son menos estables a largo plazo o requieren registro (MapTiler). |
| **Complejidad para el caso de uso** | Ideal para polilíneas y decenas/cientos de trofeos; suficiente incluso con miles de puntos. | Sobredimensionado si no necesitamos mapas 3D ni rotación vectorial. |

**Decisión:** **Leaflet** con capa base **CartoDB Voyager** (colores suaves donde la línea roja sobresale con claridad) y respaldo automático a **OpenStreetMap**.

### 3.3. OSRM + Nominatim vs. otras opciones gratuitas

- **Perfil de ruta elegido: `driving` (carretera).**
  - *Motivo:* El objetivo es recorrer distancias largas entre ciudades y países («Illescas → Zaragoza → Barcelona → resto del mundo por carretera»). Los servidores públicos gratuitos de OSRM ofrecen cobertura mundial estable en perfil `driving`; en cambio, los perfiles peatonales (`foot`) suelen fallar, agotarse por tiempo o quedar cortados en trayectos interurbanos de cientos o miles de kilómetros.
- **Servicios elegidos:**
  - **Rutas (en cascada):**
    1. Principal: **FOSSGIS OSRM** (`routing.openstreetmap.de/routed-car`), mantenido por la comunidad alemana de OSM con muy buena estabilidad.
    2. Respaldo automático: **OSRM Demo** (`router.project-osrm.org/route/v1/driving`).
    3. *Extensión opcional sin coste:* Soporte preparado para clave gratuita de **OpenRouteService (ORS)** mediante secreto opcional `ORS_API_KEY` si alguna vez los servidores públicos de OSRM sufrieran caídas prolongadas.
  - **Búsqueda y geocodificación inversa:** **Nominatim** (`nominatim.openstreetmap.org`), invocado siempre desde el Worker con cabecera `User-Agent` identificativa, idioma `es` y caché.
- **Alternativas descartadas como principales:**
  - *Google Maps / Mapbox:* Requieren tarjeta de crédito o límites más restrictivos para guardar/cachear rutas (Google prohíbe cachear geometrías).
  - *Photon (Komoot):* Muy rápido para autocompletado, pero con soporte limitado de nombres en español y sin geocodificación inversa tan precisa como Nominatim.
  - *OpenRouteService / GraphHopper como único proveedor:* Exigen registro y clave API desde el primer día y limitan la distancia máxima de ruta en sus planes gratuitos (p. ej. 6.000 km en ORS o menos en otros).
- **Limitaciones de OSRM/Nominatim gratuitos y mitigación:**
  - *Límite de peticiones (Nominatim: 1 req/s):* Búsqueda con *debounce* de 500 ms + botón explícito «Buscar», caché en Cloudflare Cache API (24 h para búsquedas) y geocodificación inversa ejecutada **solo** al guardar una sesión/tramo si la posición cambió ≥ 500 m, guardando el texto resultante en D1.
  - *Sin rutas transoceánicas por carretera:* Si se elige un destino sin conexión por carretera/ferry desde el origen actual, OSRM devolverá `NoRoute`. La app informará claramente al usuario y **nunca** sustituirá la ruta por una línea recta.

### 3.4. Respeto estricto a los límites del plan gratuito de Cloudflare

- **CPU máx. 10 ms por petición en Workers:**
  - Las esperas de red (`fetch` a OSRM/Nominatim y consultas D1) **no cuentan como CPU**.
  - Se solicita a OSRM `overview=simplified&geometries=polyline` (simplificación Douglas-Peucker ejecutada en C++ en el servidor OSRM). Una ruta de 1.000 km ocupa típicamente 5–15 KB y 400–1.500 puntos.
  - En las lecturas (`GET /api/state`), el Worker **no procesa geometría**: devuelve las polilíneas ya guardadas y la posición actual ya precalculada en D1 (< 1 ms de CPU).
  - Al registrar una sesión o fijar destino, el Worker decodifica únicamente la polilínea simplificada del tramo activo (< 2 ms de CPU) para calcular las coordenadas `(lat, lng)` exactas de la posición actual.
  - El particionado visual entre «línea roja completada» y «línea gris pendiente» del tramo activo se calcula en el **navegador del cliente** (0 ms de CPU en el Worker).
- **Almacenamiento y lecturas D1 (5 GB / 5M lecturas/día / 100k escrituras/día):**
  - Almacenar distancias en **metros enteros** y rutas en formato *Encoded Polyline* (~10 KB/tramo) permite guardar miles de tramos consumiendo apenas unos megabytes.
  - Los tramos completados son inmutables y pueden llevar cabeceras de caché o cargarse de forma ligera.

---

## 4. Modelo de datos en D1 (SQLite)

Para evitar cualquier error de precisión con decimales en coma flotante (`0.1 + 0.2 !== 0.3`), todas las distancias se almacenan en **metros enteros** (`INTEGER`, 1 km = 1.000 m; admite hasta 3 decimales de km, p. ej. `12,35 km` = `12350 m`).

### 4.1. Tablas

#### `journey_state` (fila única `id = 1`)
Guarda el estado global derivado del recorrido para lecturas instantáneas y consistencia atómica.

| Campo | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY CHECK (id = 1)` | Garantiza una única fila de estado. |
| `initial_origin_name` | `TEXT` | `NOT NULL DEFAULT 'Calle Mario Benedetti, 9, Illescas, Toledo'` | Origen inicial fijo del viaje. |
| `initial_origin_lat` | `REAL` | `NOT NULL DEFAULT 40.1486` | Latitud exacta de C/ Mario Benedetti 9, Illescas (se afinará al metro con OSM/Nominatim al crear la migración). |
| `initial_origin_lng` | `REAL` | `NOT NULL DEFAULT -3.8286` | Longitud exacta de C/ Mario Benedetti 9, Illescas. |
| `current_origin_name` | `TEXT` | `NOT NULL DEFAULT 'Calle Mario Benedetti, 9, Illescas, Toledo'` | Punto de partida del próximo tramo (o del actual). |
| `current_origin_lat` | `REAL` | `NOT NULL DEFAULT 40.1486` | Latitud del origen actual. |
| `current_origin_lng` | `REAL` | `NOT NULL DEFAULT -3.8286` | Longitud del origen actual. |
| `active_leg_id` | `INTEGER` | `NULL REFERENCES legs(id)` | ID del tramo en curso (`NULL` si no hay destino fijado). |
| `unassigned_carryover_m` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (>= 0)` | Metros sobrantes de tramos ya completados esperando nuevo destino. |
| `current_lat` | `REAL` | `NOT NULL DEFAULT 40.1486` | Latitud actual en el mapa. |
| `current_lng` | `REAL` | `NOT NULL DEFAULT -3.8286` | Longitud actual en el mapa. |
| `current_place_label` | `TEXT` | `NOT NULL DEFAULT 'en Illescas'` | Texto legible («cerca de Getafe», «en Illescas»). |
| `current_place_geocoded_lat` | `REAL` | `NULL` | Última latitud geocodificada (evita llamadas repetidas a Nominatim). |
| `current_place_geocoded_lng` | `REAL` | `NULL` | Última longitud geocodificada. |
| `reset_in_progress` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (IN (0,1))` | Bandera interna usada solo dentro de la transacción atómica de `/api/reset`. |
| `updated_at` | `TEXT` | `NOT NULL` | Marca temporal ISO-8601 UTC. |

#### `legs` (tramos / destinos)

| Campo | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Identificador del tramo. |
| `order_index` | `INTEGER` | `NOT NULL UNIQUE` | Orden secuencial continuo (`1, 2, 3...`). |
| `status` | `TEXT` | `NOT NULL CHECK (status IN ('active', 'completed'))` | Estado del tramo. |
| `origin_name` | `TEXT` | `NOT NULL` | Nombre del origen del tramo. |
| `origin_lat` | `REAL` | `NOT NULL` | Latitud de origen. |
| `origin_lng` | `REAL` | `NOT NULL` | Longitud de origen. |
| `destination_name` | `TEXT` | `NOT NULL` | Nombre del destino elegido. |
| `destination_short_name` | `TEXT` | `NOT NULL` | Nombre corto para badges/trofeos (ej. «Zaragoza»). |
| `destination_lat` | `REAL` | `NOT NULL` | Latitud de destino. |
| `destination_lng` | `REAL` | `NOT NULL` | Longitud de destino. |
| `distance_m` | `INTEGER` | `NOT NULL CHECK (distance_m > 0)` | Distancia total de la ruta real por carretera (metros). |
| `carryover_in_m` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (>= 0)` | Metros sobrantes heredados del tramo anterior al iniciar este. |
| `carryover_out_m` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (>= 0)` | Metros sobrantes generados al completar este tramo. |
| `route_polyline` | `TEXT` | `NOT NULL` | Geometría simplificada en formato Google Polyline5 (OSRM). |
| `route_provider` | `TEXT` | `NOT NULL` | Proveedor usado (`osrm-fossgis`, `osrm-demo`, `ors`). |
| `completed_at` | `TEXT` | `NULL` | Fecha de llegada `YYYY-MM-DD` (derivada de la sesión que completó el tramo). |
| `created_at` | `TEXT` | `NOT NULL` | Fecha de creación ISO-8601 UTC. |
| `updated_at` | `TEXT` | `NOT NULL` | Fecha de última actualización ISO-8601 UTC. |

#### `sessions` (sesiones de carrera o caminata)

| Campo | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Identificador de sesión. |
| `session_date` | `TEXT` | `NOT NULL` | Fecha de la actividad (`YYYY-MM-DD`). |
| `distance_m` | `INTEGER` | `NOT NULL CHECK (distance_m > 0 AND distance_m <= 500000)` | Distancia en metros (> 0 y ≤ 500 km por sesión). |
| `activity_type` | `TEXT` | `NOT NULL CHECK (activity_type IN ('run', 'walk'))` | `'run'` (correr) o `'walk'` (andar). |
| `note` | `TEXT` | `NULL` | Nota opcional (máx. 500 caracteres). |
| `leg_id` | `INTEGER` | `NULL REFERENCES legs(id)` | Tramo al que pertenece (`NULL` si aún no hay destino fijado). |
| `locked` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (locked IN (0, 1))` | `1` si pertenece a un tramo completado (inmutable). |
| `created_at` | `TEXT` | `NOT NULL` | Marca temporal ISO-8601 UTC. |
| `updated_at` | `TEXT` | `NOT NULL` | Marca temporal ISO-8601 UTC. |

### 4.2. Índices y restricciones adicionales

- `CREATE UNIQUE INDEX idx_legs_single_active ON legs(status) WHERE status = 'active';` → Garantiza a nivel de base de datos que **nunca pueda haber más de un tramo activo**.
- `CREATE INDEX idx_legs_order ON legs(order_index);`
- `CREATE INDEX idx_sessions_date ON sessions(session_date DESC, id DESC);` → Acelera la vista mensual de calendario.
- `CREATE INDEX idx_sessions_leg_locked ON sessions(leg_id, locked);` → Acelera el cálculo del progreso del tramo activo y el listado de sesiones pendientes.

### 4.3. *Triggers* de inmutabilidad en D1

Para blindar los tramos completados y sus sesiones **incluso a nivel de base de datos**, la migración inicial incluirá 4 *triggers*:

1. `trg_legs_no_update_completed`: Impide cualquier `UPDATE` sobre filas de `legs` donde `OLD.status = 'completed'`.
2. `trg_legs_no_delete_completed`: Impide cualquier `DELETE` sobre `legs` donde `OLD.status = 'completed'`, **salvo** cuando `journey_state.reset_in_progress = 1` (activo únicamente dentro del lote atómico de `/api/reset`).
3. `trg_sessions_no_update_locked`: Impide cualquier `UPDATE` sobre filas de `sessions` donde `OLD.locked = 1`.
4. `trg_sessions_no_delete_locked`: Impide cualquier `DELETE` sobre `sessions` donde `OLD.locked = 1`, **salvo** cuando `journey_state.reset_in_progress = 1`.

### 4.4. Migraciones, estado limpio y copias de seguridad

- **Migraciones:** Gestionadas con `wrangler d1 migrations apply` en `migrations/0001_initial_schema.sql` (crea tablas, índices, triggers e inserta únicamente la fila inicial de `journey_state` con origen **Illescas**, 0 km, sin destino ni sesiones ni datos de prueba).
- **Exportación / copias de seguridad:**
  - Botón en Ajustes y antes del Reinicio total que descarga un archivo `recorrido-virtual-backup-YYYY-MM-DD.json` desde `GET /api/export` con metadatos de versión, `journey_state`, todos los `legs` (incluyendo polilíneas) y todas las `sessions`.
  - Además, Cloudflare permite en cualquier momento exportar un volcado SQL completo con `wrangler d1 export` y mantiene *Time Travel* (restauración a cualquier minuto de los últimos 7 días en el plan gratuito).

---

## 5. Diseño de la API

Todos los endpoints bajo `/api/*` exigen un JWT válido de Cloudflare Access correspondiente a `[TU_EMAIL]` y devuelven JSON con mensajes de error claros en español (`{ "error": "...", "code": "..." }`).

| Método | Ruta | Qué hace | Entrada | Salida |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Comprobación de estado del servicio y D1 (autenticada). | — | `{ ok: true, email, d1Ok: true }` |
| `GET` | `/api/state` | Estado completo para inicializar la app: mapa, estadísticas, tramo activo, tramos completados (trofeos) y sesiones pendientes. | — | `{ journey, stats, activeLeg, completedLegs, pendingSessions }` |
| `GET` | `/api/places/search` | Busca lugares del mundo vía Nominatim (en español, con caché). | Query `?q=Zaragoza` | `{ results: [{ displayName, shortName, subtitle, lat, lng }] }` |
| `POST` | `/api/legs/current` | Fija un nuevo destino (cuando no hay tramo activo). Calcula la ruta real por carretera en OSRM, asigna sobrantes y sesiones pendientes. | `{ destinationName, destinationShortName, lat, lng, confirmAutoComplete? }` | `201`: estado actualizado + flag `completedNow` y trofeo si se completó al instante; o `409` si requiere confirmación por auto-completado. |
| `PUT` | `/api/legs/current` | Cambia el destino del **tramo en curso** manteniendo su mismo origen, sobrantes y sesiones. Recalcula la ruta real. | `{ destinationName, destinationShortName, lat, lng, confirmAutoComplete? }` | `200`: estado actualizado (o `409` con `{ requiresConfirmation: true, currentProgressKm, newDistanceKm, surplusKm }` si la nueva ruta es más corta que lo avanzado). |
| `DELETE` | `/api/legs/current` | Elimina el **tramo en curso** sin borrar sesiones ni sobrantes (los devuelve a estado pendiente desde el mismo origen). | — | `200`: estado actualizado. |
| `GET` | `/api/sessions` | Lista sesiones por mes para el calendario o todas paginadas. | Query `?month=2026-05` (opcional) | `{ sessions: [...], monthTotalKm, monthCount }` |
| `POST` | `/api/sessions` | Registra una nueva sesión (correr/andar), actualiza progreso y posición actual; si alcanza el destino, cierra el tramo, bloquea sus sesiones y calcula sobrantes. | `{ sessionDate, distanceKm, activityType, note? }` | `201`: `{ session, state, celebration?: { leg, surplusKm } }` |
| `PUT` | `/api/sessions/:id` | Edita una sesión **no bloqueada** (del tramo en curso o pendiente) y recalcula el avance. Rechaza con `403` si `locked = 1`. | `{ sessionDate, distanceKm, activityType, note?, confirmAutoComplete? }` | `200`: `{ session, state, celebration? }` (o `409` si editarla completaría y cerraría el tramo). |
| `DELETE` | `/api/sessions/:id` | Elimina una sesión **no bloqueada** y recalcula el avance del tramo actual. Rechaza con `403` si `locked = 1`. | — | `200`: `{ state }` |
| `GET` | `/api/export` | Genera y descarga copia de seguridad completa en JSON. | — | `application/json` con cabecera `Content-Disposition: attachment`. |
| `POST` | `/api/reset` | **Reinicio total** atómico: borra todas las sesiones, tramos y trofeos y restaura Illescas a 0 km. | `{ confirmation: "REINICIAR" }` + cabecera `X-Requested-With: la-linea-roja` | `200`: estado inicial limpio. |

---

## 6. Pantallas y componentes de la interfaz

La interfaz sigue un enfoque **mobile-first** con estética moderna, limpia y luminosa (fondo claro, acento **rojo recorrido `#DC2626`**, grises neutros, tipografía legible y alto contraste WCAG AA).

### 6.1. Navegación

- **Móvil:** Barra de navegación inferior fija con 4 accesos + botón flotante (FAB) «+ Sesión» siempre a un toque desde el mapa:
  1. **Mapa** (vista principal)
  2. **Calendario** (calendario mensual y detalle de sesiones)
  3. **Trofeos** (lista de destinos alcanzados + estadísticas detalladas)
  4. **Gestión** (edición del tramo en curso, copia de seguridad y zona de peligro/reinicio)
- **PC / Tablet panorámica:** Barra lateral izquierda limpia (navegación + tarjeta de resumen del tramo activo + botón destacado «Registrar sesión») y el área principal ocupada por el mapa a pantalla completa (o la vista activa).

### 6.2. Vista principal: Mapa

- **Protagonismo visual:** Ocupa la mayor parte de la pantalla.
- **Capas sobre el mapa:**
  - **Línea roja sólida** (`#DC2626`, grosor destacado con borde blanco sutil para contraste): todos los tramos completados + la porción recorrida del tramo actual.
  - **Línea gris discontinua** (`#64748B`, patrón `8 8`): porción restante del tramo actual hasta el destino.
  - **Marcador de origen inicial (Illescas):** Pin limpio de salida.
  - **Marcador de posición actual:** Punto animado/destacado rojo con halo blanco y tooltip/tarjeta con el lugar aproximado («cerca de Getafe»).
  - **Marcador de destino actual:** Bandera de meta.
  - **Iconos de trofeo (destinos alcanzados):** Icono visual compacto (24–28 px, dorado con borde oscuro para destacar) envuelto en un **área táctil transparente de 44×44 px** (`button` accesible con `aria-label="Trofeo: Zaragoza"`) para tocarlo sin esfuerzo en móvil aunque se arrastre el mapa.
- **Tarjeta compacta flotante (superior o inferior deslizable en móvil):**
  - Si hay destino activo: «Illescas → Zaragoza», barra de progreso, `142,5 / 350,0 km (40,7 %)`, «Faltan 207,5 km», y «Posición: cerca de Guadalajara».
  - Si no hay destino fijado (estado vacío cuidado): Mensaje amable («Sin destino fijado · Origen actual: Illescas» + si hay km sobrantes/pendientes, los muestra claramente) y botón principal **«Elegir destino»**.
- **Controles grandes y cómodos en móvil:** Botones táctiles de ≥ 44×44 px para centrar en posición actual, encuadrar todo el recorrido y abrir el registro rápido de sesión.
- **Alternativa si el mapa no puede cargar (sin conexión o fallo de teselas):**
  - En lugar de un recuadro gris vacío, se muestra un panel informativo claro («No se pudo cargar el mapa interactivo») con el resumen del tramo, barra de progreso visual, posición actual y una **lista directa clicable de los destinos alcanzados** que abre el mismo modal de trofeo. Nunca dará la sensación de que tocar un trofeo no hace nada.

### 6.3. Modal de trofeo (desde el mapa o desde la lista de Trofeos)

Al tocar cualquier trofeo se abre al instante un modal sobre la pantalla (con cierre por botón, tecla `Esc` o clic fuera) mostrando:
- Icono de trofeo y título del destino alcanzado.
- **Origen del tramo** (ej. Illescas).
- **Destino alcanzado** (ej. Zaragoza).
- **Kilómetros totales del tramo** (ej. 350,4 km).
- **Fecha de llegada** en formato español (ej. 10 de mayo de 2026).
- Número de etapa (ej. «Etapa #1»).

### 6.4. Modal / hoja inferior: Registrar sesión (a un toque)

- Campos:
  - **Fecha** (por defecto hoy, selector de fecha).
  - **Kilómetros** (teclado numérico decimal en móvil con `inputmode="decimal"`, acepta coma o punto español, ej. `8,5` o `8.5`).
  - **Tipo:** selector grande de dos botones (**Correr** / **Andar**).
  - **Nota opcional** (texto breve).
- Validación inmediata en español y botón principal **«Guardar sesión»**.
- Tras guardar:
  - Toast de confirmación («Sesión de 8,5 km guardada»).
  - Actualización instantánea de la línea roja y estadísticas.
  - Si la sesión completa el destino: **celebración discreta** (modal breve con trofeo, animación suave opcional respetando `prefers-reduced-motion`, km sobrantes guardados y botón directo «Elegir siguiente destino»).

### 6.5. Selector de destino (modal de búsqueda)

- Caja de búsqueda con botón «Buscar» y sugerencias tras pausa de escritura.
- Lista desambiguada de resultados de Nominatim mostrando nombre principal, región/provincia y país (ej. *Córdoba, Andalucía, España* frente a *Córdoba, Argentina*).
- Al elegir uno, vista previa con confirmación si el cálculo de ruta implica auto-completar por km previos.
- Si OSRM falla o no existe ruta por carretera, muestra un aviso claro con botón **«Reintentar»** sin crear nunca una línea recta.

### 6.6. Vista de Calendario y Estadísticas

- **Calendario mensual:** Cuadrícula L–D con navegación mes anterior/siguiente y botón «Hoy». Cada día con actividad muestra los km totales del día y un indicador visual (correr/andar).
- **Detalle de día / sesiones:** Al tocar un día se listan sus sesiones:
  - Sesiones del tramo en curso (o pendientes): botones de **Editar** y **Eliminar** (con confirmación).
  - Sesiones de tramos completados: insignia con icono de **candado** y texto **«Tramo completado»**, sin acciones destructivas.
- **Panel de estadísticas motivadoras:**
  - Kilómetros totales acumulados.
  - Número total de sesiones (desglose correr/andar).
  - Kilómetros del tramo actual y porcentaje completado.
  - Kilómetros restantes para el destino actual.
  - Número de destinos alcanzados.
  - Posición actual aproximada.

### 6.7. Vista de Gestión (Edición del tramo en curso y Reinicio total)

Claramente separada del uso diario en 3 bloques diferenciados:

1. **Tramo en curso (editable):**
   - Muestra origen, destino actual, distancia, sobrantes aplicados y progreso.
   - Acciones: **«Cambiar destino»** (recalcula ruta desde el mismo origen) y **«Eliminar destino actual»** (con confirmación).
   - Listado de las sesiones pertenecientes al tramo actual (o sesiones pendientes si no hay destino) con acceso directo a editar/eliminar.
   - Nota explicativa clara: los tramos ya completados no aparecen aquí porque son definitivos e inmutables.
2. **Copia de seguridad:**
   - Botón **«Descargar copia de seguridad (JSON)»** para guardar todos los datos en el dispositivo.
3. **Zona de peligro — Reinicio total:**
   - Recuadro con borde rojo suave y botón **«Reiniciar recorrido»**.
   - Al pulsarlo se abre un modal en dos pasos claros:
     - **Paso 1:** Aviso explícito de acción irreversible (borra sesiones, tramos, trofeos, fechas y sobrantes, volviendo a Illescas y 0 km; no afecta al acceso con Google ni a Cloudflare) + botón destacado **«Descargar copia de seguridad primero»**.
     - **Paso 2:** Campo de confirmación reforzada donde debes escribir exactamente `REINICIAR` para habilitar el botón final «Confirmar reinicio total».
   - Al completarse, la interfaz se actualiza de inmediato al estado inicial limpio sin necesidad de recargar.

### 6.8. Comportamiento PWA y sin conexión

- `manifest.webmanifest` en español (`name: "Recorrido virtual"`, `short_name: "Recorrido"`, `display: "standalone"`, iconos 192×192, 512×512 y maskable).
- Service Worker cachea el cascarón de la app (HTML, JS, CSS, iconos).
- Si se pierde la conexión: banner superior visible («Sin conexión a internet. Algunas acciones requieren conexión.»), el registro/edición muestra un aviso claro si no hay red, y si se abre la app totalmente offline se muestra una pantalla informativa útil con los últimos datos cacheados en lectura (si existen) en lugar de una pantalla en blanco o negra.

---

## 7. Lógica de progreso y reglas de negocio

Toda la lógica crítica vivirá en un módulo puro de dominio (`src/shared/progress.ts`) compartido/testeado con cobertura unitaria exhaustiva y ejecutado siempre en el servidor dentro de operaciones atómicas (`db.batch()`).

### 7.1. Reparto de kilómetros y cálculo de avance

- **Avance del tramo activo:**
  $$\text{avance\_m} = \text{leg.carryover\_in\_m} + \sum \text{session.distance\_m (del tramo activo)}$$
- **Sin tramo activo (sesiones pendientes):**
  $$\text{disponible\_m} = \text{journey.unassigned\_carryover\_m} + \sum \text{session.distance\_m (leg\_id IS NULL)}$$
- **Kilómetros totales acumulados:**
  $$\text{total\_m} = \sum \text{session.distance\_m (todas las sesiones)}$$
  *(Nota: equivale exactamente a la suma de `distance_m` de tramos completados + avance del tramo activo + sobrantes/pendientes, sin duplicar nunca los sobrantes).*

### 7.2. Completar un destino, trofeos, fecha de llegada y sobrantes

Cuando al registrar una sesión (o al editar una sesión / acortar el destino actual tras confirmación) se cumple `avance_m >= leg.distance_m`:

1. **Orden cronológico:** Se ordenan las sesiones del tramo por `(session_date ASC, created_at ASC, id ASC)`.
2. **Determinación de la sesión que completó el tramo:**
   - Se acumula partiendo de `leg.carryover_in_m`.
   - En el caso habitual (al añadir una sesión nueva), es precisamente esa sesión la que cruza `leg.distance_m`.
   - Si el destino se acortó o se fijó con sesiones previas ya acumuladas, se recorre en orden cronológico hasta la sesión exacta `S_c` que cruza `leg.distance_m`:
     - `completed_at` = `S_c.session_date` (si `carryover_in_m` ya superaba por sí solo `leg.distance_m`, se toma la fecha de llegada del último tramo completado).
     - Todas las sesiones hasta `S_c` inclusive permanecen en el tramo y pasan a `locked = 1`.
     - Si al acortar un destino hubiera sesiones cronológicamente posteriores a `S_c` que ni siquiera fueron necesarias para llegar, se desvinculan del tramo (`leg_id = NULL`, `locked = 0`) quedando como sesiones pendientes del siguiente tramo.
3. **Sobrantes:**
   - `carryover_out_m` = `(carryover_in_m + suma de sesiones bloqueadas del tramo) - leg.distance_m`.
   - Ese excedente se suma a `journey_state.unassigned_carryover_m`.
4. **Cierre y continuidad:**
   - `leg.status` pasa a `'completed'`.
   - `journey_state.current_origin_*` se actualiza exactamente a las coordenadas y nombre del destino recién alcanzado.
   - `journey_state.active_leg_id` pasa a `NULL`.
   - `journey_state.current_lat/lng` se fija en el destino alcanzado (hasta que se fije nuevo destino y se apliquen los sobrantes sobre la nueva ruta).
5. **Nuevo tramo posterior:**
   - Al elegir el siguiente destino, empieza exactamente en `current_origin_*`, recibe `carryover_in_m = journey_state.unassigned_carryover_m` (que se pone a `0`) y adopta las sesiones pendientes (`leg_id IS NULL`). Si la suma ya avanza varios km, la línea roja y la posición actual avanzan automáticamente por el nuevo tramo.

### 7.3. Posición actual sobre la ruta real

- Con `avance_m` y la polilínea decodificada del tramo activo (secuencia de puntos $P_0, P_1, \dots, P_n$):
  1. Se calcula la longitud acumulada de cada segmento con Haversine.
  2. Como la suma de segmentos simplificados puede diferir ligeramente (~0,5–2 %) de la `distance_m` oficial reportada por OSRM, se normaliza la proporción $r = \min(1, \text{avance\_m} / \text{leg.distance\_m})$ y se busca la distancia $r \times L_{\text{polyline}}$ sobre la polilínea.
  3. Se interpola linealmente en el segmento exacto donde cae ese punto, obteniendo `(current_lat, current_lng)` exactamente **encima de la carretera**.
- Si el punto se movió ≥ 500 m respecto a `(current_place_geocoded_lat, current_place_geocoded_lng)`, el Worker consulta Nominatim Reverse (`zoom=10`, `accept-language=es`) y guarda «cerca de [municipio/localidad]» en `journey_state.current_place_label`. Si Nominatim falla puntualmente, conserva el último texto válido o muestra un texto neutral («en ruta hacia [destino]») sin bloquear nunca el guardado de la sesión.

### 7.4. Recálculo al editar o eliminar en el tramo en curso

- **Editar/eliminar sesión del tramo en curso:** Se recalcula `avance_m` a partir de `carryover_in_m + SUM(sesiones del tramo)`. Como `carryover_in_m` nunca se reduce y las sesiones bloqueadas no se pueden tocar, es imposible deshacer un tramo completado.
- **Cambiar destino en curso:** Se calcula la nueva ruta desde el mismo `leg.origin_*`.
  - Si `avance_m < new_distance_m`: se actualiza destino, distancia, polilínea y posición actual.
  - Si `avance_m >= new_distance_m`: el servidor responde con previsualización solicitando confirmación explícita; al confirmar, completa el tramo con trofeo y guarda los km sobrantes para el siguiente.
- **Eliminar destino en curso:** Se devuelve `leg.carryover_in_m` a `journey_state.unassigned_carryover_m`, las sesiones del tramo pasan a `leg_id = NULL` (`locked = 0`), y se borra el tramo activo. No se pierde ningún kilómetro.

### 7.5. Garantía de inmutabilidad de tramos completados

Triple barrera:
1. **UI:** Sin botones de edición/borrado en tramos completados ni sesiones con `locked = 1` (candado «Tramo completado»).
2. **API:** Comprobación explícita de `status === 'active'` y `locked === 0` antes de cualquier mutación; respuesta HTTP `403`.
3. **D1:** *Triggers* `BEFORE UPDATE` y `BEFORE DELETE` en `legs` y `sessions` que abortan a nivel de motor SQLite cualquier alteración de datos cerrados.

---

## 8. Seguridad y guía manual de Cloudflare Access con Google

### 8.1. Defensa en profundidad (sin dominio propio, sobre `workers.dev`)

1. **Bloqueo en el borde (Cloudflare Access sobre `workers.dev`):** Se habilita Cloudflare Access directamente sobre el Worker `la-linea-roja.<tu-subdominio>.workers.dev` desde el panel de Workers (**Settings → Domains & Routes → Enable Cloudflare Access**). La aplicación de Access generada se configura con **Google** como único proveedor de identidad y una única política **Allow** restringida exclusivamente a `Emails: [TU_EMAIL]`; cualquier otro correo (incluido cualquier otro Gmail) es rechazado en el borde antes de llegar al Worker o a los assets.
2. **Eliminación de URLs de preview:**
   - En `wrangler.jsonc` se establecerá `"workers_dev": true` y **`"preview_urls": false`**, de modo que **no se generen URLs de preview** ni rutas secundarias desprotegidas.
   - Si alguna vez se activaran previews desde Cloudflare Workers Builds, Cloudflare Access sobre el Worker cubre también las URLs de preview del propio Worker, y además la validación JWT del backend actúa como segunda barrera infranqueable.
3. **Validación JWT en el backend (Worker):**
   - Middleware aplicado a todo `/api/*` que extrae `Cf-Access-Jwt-Assertion`.
   - Descarga y cachea las claves públicas JWKS de `https://<TU_EQUIPO>.cloudflareaccess.com/cdn-cgi/access/certs`.
   - Verifica con `crypto.subtle`: firma RS256, expiración (`exp`), `nbf`, emisor (`iss`), audiencia (`aud === env.CF_ACCESS_AUD`) y correo (`email.toLowerCase() === env.ALLOWED_EMAIL.toLowerCase()`).
   - Si falta el token o no coincide exactamente con `[TU_EMAIL]`, devuelve `401`/`403` sin leer ni escribir en D1.
4. **Duración de sesión:** Configurada a **1 mes** (`1 month`) en la aplicación de Cloudflare Access (disponible en el plan gratuito de Zero Trust) para evitar reautenticaciones diarias.
5. **Protección del endpoint `/api/reset`:** Exige JWT verificado + cabecera personalizada `X-Requested-With: la-linea-roja` + cuerpo JSON `{ "confirmation": "REINICIAR" }` + validación de `Origin` del mismo host.
6. **Cero secretos en el repositorio:** `CF_ACCESS_AUD`, `CF_ACCESS_TEAM_DOMAIN` y `ALLOWED_EMAIL` se configuran exclusivamente como secretos/variables en Cloudflare (vía `wrangler secret put` o el panel de Cloudflare), nunca en git ni en el chat.

### 8.2. Guía paso a paso manual: Google OAuth + Cloudflare Access (sobre `workers.dev`)

> [!IMPORTANT]
> Nunca pegues el *Client Secret* de Google ni el `AUD` en el chat ni en archivos del repositorio. Introdúcelos directamente en los paneles de Google Cloud y Cloudflare siguiendo estos pasos.

#### Paso 1: Crear el proyecto y credenciales OAuth en Google Cloud
1. Entra en [Google Cloud Console](https://console.cloud.google.com/) con tu cuenta de Google.
2. En la barra superior, crea un proyecto nuevo (por ejemplo, `Recorrido Virtual Auth`) y selecciónalo.
3. Antes de crear el cliente OAuth, anota tu **Team Domain** de Cloudflare Zero Trust: lo verás en el panel de Cloudflare → **Zero Trust** → **Settings** → **Custom Pages** (tiene la forma `tu-equipo.cloudflareaccess.com`).

#### Paso 2: Configurar la pantalla de consentimiento OAuth
1. En Google Cloud Console, ve a **Google Auth Platform** (o **APIs y servicios → Pantalla de consentimiento de OAuth**).
2. Elige **Externo** (*External*) como tipo de usuario (necesario para cuentas `@gmail.com` personales).
3. Completa únicamente los campos obligatorios:
   - Nombre de la aplicación: `Recorrido virtual`
   - Correo de asistencia al usuario y contacto del desarrollador: tu correo `[TU_EMAIL]`.
4. En **Permisos (Scopes)**: no añadas permisos sensibles; bastan los básicos por defecto (`openid`, `email`, `profile`).
5. En **Audiencia / Estado de publicación**:
   - Puedes dejarla en **Pruebas (Testing)** añadiendo tu correo `[TU_EMAIL]` como usuario de prueba (y temporalmente una segunda cuenta de prueba para verificar el bloqueo del paso 6), **o bien** pulsar **Publicar aplicación** (*In production*): al usar solo permisos básicos de inicio de sesión, **no requiere verificación de Google** y evita que las sesiones de prueba expiren a los 7 días. *(Recomendado: publicar en Producción con solo scopes básicos, dejando el control de acceso exclusivo en Cloudflare Access).*

#### Paso 3: Crear el ID de cliente OAuth (Aplicación web)
1. En Google Cloud Console, ve a **Clientes** (o **Credenciales → Crear credenciales → ID de cliente de OAuth**).
2. Tipo de aplicación: **Aplicación web**.
3. Nombre: `Cloudflare Access Recorrido Virtual`.
4. En **Orígenes de JavaScript autorizados**, añade:
   - `https://<TU_EQUIPO>.cloudflareaccess.com`
5. En **URI de redireccionamiento autorizados**, añade:
   - `https://<TU_EQUIPO>.cloudflareaccess.com/cdn-cgi/access/callback`
6. Pulsa **Crear**. Google te mostrará en pantalla el **ID de cliente** (*Client ID*) y el **Secreto de cliente** (*Client Secret*). Déjalo abierto para el siguiente paso.

#### Paso 4: Añadir Google como proveedor de identidad en Cloudflare Zero Trust
1. Abre el panel de [Cloudflare Zero Trust](https://one.dash.cloudflare.com/).
2. Ve a **Settings → Authentication → Login methods → Add new → Google**.
3. Pega el **App ID** (ID de cliente de Google) y el **Client Secret** (Secreto de cliente de Google) directamente en el panel de Cloudflare.
4. Pulsa **Save** y haz clic en el botón **Test** de Cloudflare para comprobar que Google devuelve tu correo correctamente.

#### Paso 5: Activar Cloudflare Access en el Worker `la-linea-roja` y fijar la política exclusiva
1. Tras el primer despliegue del Worker `la-linea-roja`, abre el panel de Cloudflare → **Workers & Pages → `la-linea-roja` → Settings → Domains & Routes**.
2. En la fila de tu URL `la-linea-roja.<tu-subdominio>.workers.dev`, pulsa **Enable Cloudflare Access** (y asegúrate de que **Preview URLs** está desactivado).
3. Pulsa **Manage Cloudflare Access** para abrir la aplicación de Access recién creada en Zero Trust y edítala así:
   - **Application name:** `Recorrido virtual`
   - **Session duration:** `1 month`
4. En **Identity providers**:
   - Desmarca «Accept all available identity providers».
   - Marca **únicamente Google** (asegúrate de que *One-time PIN* queda desactivado).
5. En **Policies**, edita o reemplaza la política por una única regla:
   - **Policy name:** `Solo propietario`
   - **Action:** `Allow`
   - **Configure rules → Include → Emails:** introduce exclusivamente tu correo `[TU_EMAIL]`.
6. Guarda la aplicación. En la pestaña **Overview** de esa aplicación de Access, copia el valor **Application Audience (AUD) Tag** (lo guardarás luego como secreto `CF_ACCESS_AUD` en tu Worker).

#### Paso 6: Comprobar que otra cuenta de Google NO puede entrar
1. Abre una ventana de incógnito en el navegador y accede a `https://la-linea-roja.<tu-subdominio>.workers.dev`.
2. Debe aparecer directamente la pantalla de Cloudflare Access con botón de Google (sin opción de código por correo).
3. Inicia sesión con una **segunda cuenta de Google** distinta a `[TU_EMAIL]`.
4. Resultado esperado: Cloudflare muestra la pantalla **«Access Denied / That account does not have access»** y ni el HTML ni `/api/state` llegan a cargarse.
5. Repite en otra ventana de incógnito con `[TU_EMAIL]`: debe entrar directamente a la app y mantener la sesión iniciada sin pedir login de nuevo al reabrir.

---

## 9. Plan de implementación

Tareas ordenadas por fase, distinguiendo lo que **implementaré automáticamente** en el repositorio y lo que **harás tú manualmente** en los paneles de Google/Cloudflare (o automáticamente si se conecta el plugin de Cloudflare en una nueva conversación).

| Fase | Tareas | Responsable |
| :--- | :--- | :--- |
| **1. Base del proyecto** | Inicializar estructura en `la-linea-roja`: `package.json`, TypeScript, Vite, React, Tailwind CSS, Hono, Zod, Leaflet, `vite-plugin-pwa`, `wrangler.jsonc` (con `name: "la-linea-roja"`, `workers_dev: true`, `preview_urls: false`, Static Assets y binding D1 `la-linea-roja-db`). | **Automático (Agente)** |
| **2. Esquema D1 y dominio** | Crear `migrations/0001_initial_schema.sql` (tablas, índices, *triggers* de inmutabilidad y fila inicial en **Calle Mario Benedetti, 9, Illescas, Toledo**). Implementar `src/shared/progress.ts` (aritmética de metros, polilínea, interpolación Haversine, completado, sobrantes, fechas) y pruebas unitarias. | **Automático (Agente)** |
| **3. Backend API y seguridad** | Implementar Worker Hono: middleware de validación JWT de Cloudflare Access (`crypto.subtle` + caché JWKS), clientes con caché y fallback para Nominatim y OSRM, y todos los endpoints (`/api/state`, `/api/places/search`, `/api/legs/current`, `/api/sessions`, `/api/export`, `/api/reset`) + pruebas de integración con D1 local. | **Automático (Agente)** |
| **4. Frontend y PWA** | Construir interfaz completa en español: mapa Leaflet con línea roja/gris, marcadores, trofeos con área táctil 44×44 px, modal de trofeo, alternativa sin mapa, registro rápido de sesión, selector de destino, calendario mensual, estadísticas, sección de gestión del tramo en curso, copia de seguridad JSON, reinicio total en dos pasos, manifest PWA, iconos y soporte offline. | **Automático (Agente)** |
| **5. Verificación local** | Ejecutar suite de pruebas unitarias e integración, build de producción (`npm run build`), verificación en navegador local con flujo completo (crear destino, sesiones, completar tramo, comprobar bloqueo, editar tramo en curso, exportar y reiniciar). | **Automático (Agente)** |
| **6. Infraestructura Cloudflare** | Crear base de datos D1 (`wrangler d1 create la-linea-roja-db`), aplicar migración remota, desplegar Worker (`wrangler deploy`), activar Cloudflare Access sobre `workers.dev`, y subir secretos (`CF_ACCESS_AUD`, `CF_ACCESS_TEAM_DOMAIN`, `ALLOWED_EMAIL`). | **Manual (Tú, con comandos exactos listos)** |
| **7. Google OAuth + Access** | Seguir la guía del apartado 8.2 en Google Cloud Console y Cloudflare Zero Trust y probar bloqueo con una segunda cuenta de Google. | **Manual (Tú)** |
| **8. Validación final en móvil** | Instalar la PWA en tu móvil, probar gestos de mapa, trofeos, registro real y comprobar acceso bloqueado desde otro correo. | **Manual (Tú)** |

---

## 10. Plan de pruebas

### 10.1. Pruebas unitarias automatizadas (Vitest)
- **Aritmética y progreso (`progress.test.ts`):**
  - Suma exacta en metros sin errores de punto flotante (`0,1 + 0,2 = 0,3 km`).
  - Sesiones previas a fijar destino acumuladas y aplicadas al primer tramo.
  - Completado exacto (`avance === distancia`) y con sobrantes (`avance > distancia`).
  - Continuidad de origen entre tramos consecutivos y conservación de fecha de llegada exacta.
  - Cambio de destino a uno más corto que el progreso actual (flujo de confirmación, auto-completado, bloqueo de sesiones necesarias y liberación de sesiones posteriores).
  - Eliminación del destino actual conservando sobrantes y sesiones sin perder metros.
  - Decodificación de polilíneas e interpolación de posición sobre carretera (0 %, 50 %, 100 %).

### 10.2. Pruebas de integración de la API + D1 (Vitest + Workers runtime)
- **Seguridad JWT:** Peticiones sin token, con firma inválida, `aud` incorrecto, token expirado o correo distinto a `[TU_EMAIL]` → `401`/`403`.
- **Inmutabilidad:** Intentar `PUT`/`DELETE` sobre una sesión con `locked = 1` o sobre un tramo `completed` → `403`, y verificar que los *triggers* SQLite rechazan la modificación incluso en consulta directa.
- **Sin líneas rectas:** Simular caída de OSRM principal → verifica fallback al segundo servidor; simular caída de ambos o `NoRoute` → devuelve `503`/`422` sin crear ningún tramo en D1.
- **Exportación y reinicio total:**
  - `POST /api/reset` sin `"REINICIAR"` o sin cabecera → `400`/`403`.
  - `GET /api/export` devuelve todos los tramos, sesiones y polilíneas.
  - `POST /api/reset` válido borra sesiones y tramos (incluidos completados) y deja exactamente **Calle Mario Benedetti, 9, Illescas, Toledo**, 0 km, 0 sesiones y 0 trofeos.

### 10.3. Comprobaciones manuales en móvil y PC
1. **Control de acceso:**
   - Entrar en incógnito con una segunda cuenta de Google a `https://la-linea-roja.<tu-subdominio>.workers.dev` → bloqueado en Cloudflare Access.
   - Entrar con `[TU_EMAIL]` → acceso correcto; cerrar y reabrir navegador/PWA → sesión mantenida.
   - Verificar que `Preview URLs` está desactivado en el panel del Worker.
2. **Mapa y trofeos en móvil:**
   - Arrastrar y hacer zoom con dos dedos; tocar un trofeo pequeño → debe abrirse el modal al instante sin fallos de puntería.
   - Tocar el mismo destino desde la pestaña «Trofeos» → abre el mismo modal con origen, destino, km y fecha.
   - Simular bloqueo de teselas / modo avión → muestra alternativa útil y los trofeos siguen abriendo su detalle.
3. **Flujo real e inmutabilidad:**
   - Fijar un destino corto de prueba (p. ej. un pueblo a ~10 km de Illescas), registrar sesiones hasta completarlo con sobrante → aparece trofeo, celebración, candado «Tramo completado» en el calendario, y las sesiones de ese tramo no pueden editarse ni borrarse.
   - Fijar un segundo destino → empieza exactamente en el primero y ya avanza con el sobrante.
   - Cambiar y eliminar el segundo destino desde Gestión → funciona sin alterar el primer tramo ni perder sesiones.
4. **Reinicio total y estado limpio:**
   - Desde Ajustes/Gestión pulsar «Reiniciar recorrido», descargar la copia de seguridad JSON, escribir `REINICIAR` y confirmar → la app vuelve al instante a Calle Mario Benedetti, 9, Illescas, 0 km, 0 sesiones y sin trofeos, lista para tu recorrido real.
5. **Instalación PWA:**
   - Instalar en pantalla de inicio (Android Chrome / iOS Safari), abrir en modo standalone y comprobar el aviso claro en modo avión.

---

## 11. Plan de despliegue

1. **Autenticación local de Wrangler:**
   ```bash
   npx wrangler login
   ```
2. **Creación de la base de datos D1:**
   ```bash
   npx wrangler d1 create la-linea-roja-db
   ```
   Copiar el `database_id` devuelto en `wrangler.jsonc`.
3. **Aplicar migraciones en producción:**
   ```bash
   npx wrangler d1 migrations apply la-linea-roja-db --remote
   ```
4. **Primer despliegue del Worker (con `workers_dev: true` y `preview_urls: false`):**
   ```bash
   npm run build && npx wrangler deploy
   ```
   *(Mientras aún no estén cargados los secretos `CF_ACCESS_*`, la API rechazará toda petición por defecto con error de configuración segura).*
5. **Activar Cloudflare Access con Google sobre `la-linea-roja.<tu-subdominio>.workers.dev`:**
   - Seguir el apartado 8.2 (incluye copiar el `AUD` Tag de la aplicación de Access creada para el Worker).
6. **Configurar secretos en Cloudflare (sin tocar el repositorio):**
   ```bash
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
   npx wrangler secret put CF_ACCESS_AUD
   npx wrangler secret put ALLOWED_EMAIL
   ```
7. *(Opcional)* Conectar el repositorio `javiergarcialopez1983/la-linea-roja` en **Workers Builds** para despliegue automático en cada push a `main`, manteniendo **Preview URLs desactivadas**.

---

## 12. Riesgos, limitaciones y mitigaciones

| Riesgo / Limitación | Impacto | Mitigación |
| :--- | :--- | :--- |
| **Caídas temporales o rate-limit de OSRM público** | No se puede fijar o cambiar destino temporalmente. | Doble proveedor OSRM en cascada (`routing.openstreetmap.de` + `router.project-osrm.org`), timeout controlado, soporte opcional para `ORS_API_KEY` gratuita y mensaje claro con botón «Reintentar» (nunca línea recta). |
| **Límite de 1 req/s de Nominatim** | Búsquedas rápidas podrían recibir HTTP 429. | Proxy en el Worker con `User-Agent` propio, *debounce* en el buscador, caché en Cloudflare Cache API (24 h) y geocodificación inversa solo cuando la posición cambia ≥ 500 m (guardada en D1). |
| **Límite de 10 ms de CPU del plan gratuito de Workers** | Rutas de varios miles de kilómetros con decenas de miles de puntos podrían agotar la CPU. | Pedir `overview=simplified&geometries=polyline` a OSRM (simplificación en servidor), cero procesamiento de geometría en lecturas (`GET /api/state`) y particionado rojo/gris en el navegador del cliente. |
| **Rutas intercontinentales sin carretera** | OSRM no puede cruzar océanos sin ferry (ej. Europa → América). | Detectar código `NoRoute`, mostrar explicación clara en español y permitir elegir un destino alcanzable por carretera/ferry (p. ej. puerto). |
| **Teselas de mapa bloqueadas o lentas en móvil** | Mapa en blanco sin acceso a trofeos. | Respaldo automático CartoDB Voyager → OpenStreetMap y panel alternativo con progreso y lista clicable de trofeos si Leaflet/teselas fallan. |
| **Fuga de acceso por URLs de preview en `workers.dev`** | Posible salto de la política de Access. | Desactivar `preview_urls: false` en `wrangler.jsonc`, activar Cloudflare Access directamente sobre `la-linea-roja.<subdominio>.workers.dev` + validación obligatoria del JWT de Cloudflare Access dentro del propio Worker en todos los `/api/*`. |
| **Error accidental al editar o reiniciar** | Pérdida de historial motivador. | Inmutabilidad estricta de tramos completados (UI + API + triggers SQLite), confirmación en todo borrado, descarga de copia de seguridad JSON y escritura literal de `REINICIAR`. |

---

## 13. Confirmaciones aplicadas

Con tus indicaciones quedan cerradas las tres decisiones:
1. **Sin dominio propio:** Despliegue en `la-linea-roja.<tu-subdominio>.workers.dev` con `preview_urls: false` y Cloudflare Access habilitado directamente sobre el Worker.
2. **Punto de partida:** **Calle Mario Benedetti, 9, Illescas, Toledo** (con coordenadas exactas del portal nº 9 verificadas al iniciar la implementación).
3. **Nombres en Cloudflare:** Worker `la-linea-roja` y base de datos D1 `la-linea-roja-db`.

**Plan aprobado.** Listo para iniciar la implementación directa en este repositorio.
