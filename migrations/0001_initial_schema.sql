-- Migración inicial de «Recorrido virtual» (La Línea Roja)
-- Punto de partida verificado en IGN CartoCiudad y Catastro (9346101VK2494N):
-- Calle Mario Benedetti, 9, 45200 Illescas (Toledo) -> 40.146691, -3.830631

CREATE TABLE IF NOT EXISTS journey_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  initial_origin_name TEXT NOT NULL DEFAULT 'Calle Mario Benedetti, 9, Illescas, Toledo',
  initial_origin_lat REAL NOT NULL DEFAULT 40.146691,
  initial_origin_lng REAL NOT NULL DEFAULT -3.830631,
  current_origin_name TEXT NOT NULL DEFAULT 'Calle Mario Benedetti, 9, Illescas, Toledo',
  current_origin_lat REAL NOT NULL DEFAULT 40.146691,
  current_origin_lng REAL NOT NULL DEFAULT -3.830631,
  active_leg_id INTEGER NULL REFERENCES legs(id),
  unassigned_carryover_m INTEGER NOT NULL DEFAULT 0 CHECK (unassigned_carryover_m >= 0),
  current_lat REAL NOT NULL DEFAULT 40.146691,
  current_lng REAL NOT NULL DEFAULT -3.830631,
  current_place_label TEXT NOT NULL DEFAULT 'en Illescas',
  current_place_geocoded_lat REAL NULL,
  current_place_geocoded_lng REAL NULL,
  reset_in_progress INTEGER NOT NULL DEFAULT 0 CHECK (reset_in_progress IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_index INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'completed')),
  origin_name TEXT NOT NULL,
  origin_lat REAL NOT NULL,
  origin_lng REAL NOT NULL,
  destination_name TEXT NOT NULL,
  destination_short_name TEXT NOT NULL,
  destination_lat REAL NOT NULL,
  destination_lng REAL NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m > 0),
  carryover_in_m INTEGER NOT NULL DEFAULT 0 CHECK (carryover_in_m >= 0),
  carryover_out_m INTEGER NOT NULL DEFAULT 0 CHECK (carryover_out_m >= 0),
  route_polyline TEXT NOT NULL,
  route_provider TEXT NOT NULL,
  completed_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date TEXT NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m > 0 AND distance_m <= 500000),
  activity_type TEXT NOT NULL CHECK (activity_type IN ('run', 'walk')),
  note TEXT NULL,
  leg_id INTEGER NULL REFERENCES legs(id),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Índices de integridad y rendimiento
CREATE UNIQUE INDEX IF NOT EXISTS idx_legs_single_active ON legs(status) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_legs_order ON legs(order_index);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(session_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_leg_locked ON sessions(leg_id, locked);

-- Triggers de inmutabilidad en D1 (capa 3 de protección)
CREATE TRIGGER IF NOT EXISTS trg_legs_no_update_completed
BEFORE UPDATE ON legs
WHEN OLD.status = 'completed'
BEGIN
  SELECT RAISE(ABORT, 'No se puede modificar un tramo completado');
END;

CREATE TRIGGER IF NOT EXISTS trg_legs_no_delete_completed
BEFORE DELETE ON legs
WHEN OLD.status = 'completed'
  AND COALESCE((SELECT reset_in_progress FROM journey_state WHERE id = 1), 0) = 0
BEGIN
  SELECT RAISE(ABORT, 'No se puede eliminar un tramo completado');
END;

CREATE TRIGGER IF NOT EXISTS trg_sessions_no_update_locked
BEFORE UPDATE ON sessions
WHEN OLD.locked = 1
BEGIN
  SELECT RAISE(ABORT, 'No se puede modificar una sesión de un tramo completado');
END;

CREATE TRIGGER IF NOT EXISTS trg_sessions_no_delete_locked
BEFORE DELETE ON sessions
WHEN OLD.locked = 1
  AND COALESCE((SELECT reset_in_progress FROM journey_state WHERE id = 1), 0) = 0
BEGIN
  SELECT RAISE(ABORT, 'No se puede eliminar una sesión de un tramo completado');
END;

-- Fila única inicial (sin destino ni sesiones de prueba)
INSERT OR IGNORE INTO journey_state (id, updated_at)
VALUES (1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));
