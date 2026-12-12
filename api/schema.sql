-- CitySignal database (Cloudflare D1 / SQLite).
-- `reportes` holds one row per report. `eventos` is the append-only history:
-- every change is a new row, so nobody can erase how long a report has been open.
-- folio, dependencia and resuelto on `reportes` are kept in sync from `eventos` for fast map queries.

CREATE TABLE IF NOT EXISTS reportes (
  id TEXT PRIMARY KEY,
  ciudad TEXT NOT NULL,
  servicio TEXT NOT NULL,
  estado TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('status', 'problem', 'positive')),
  zona TEXT NOT NULL,           -- H3 cell (resolution 8); the exact point is never stored
  fecha INTEGER NOT NULL,       -- created, ms since epoch
  folio TEXT,                   -- official ticket number (public)
  dependencia TEXT,             -- agency in charge, from the city config
  resuelto INTEGER,             -- ms since epoch, when people said it was fixed
  navegador TEXT NOT NULL,      -- salted hash of the anonymous browser id
  actualizado INTEGER,          -- ms since epoch, last time the reporter changed the state
  ip TEXT                       -- salted hash of the IP it was sent from (to stop one person filling a zone)
);

CREATE INDEX IF NOT EXISTS reportes_fecha ON reportes (fecha);
CREATE INDEX IF NOT EXISTS reportes_abiertos ON reportes (tipo, resuelto);
CREATE INDEX IF NOT EXISTS reportes_ip ON reportes (ip, servicio, zona);
CREATE INDEX IF NOT EXISTS reportes_navegador ON reportes (navegador, fecha);

CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporte TEXT NOT NULL REFERENCES reportes (id),
  tipo TEXT NOT NULL CHECK (tipo IN ('created', 'metoo', 'folio', 'agency_resolved', 'resolved', 'still_broken')),
  fecha INTEGER NOT NULL,
  navegador TEXT,
  dato TEXT                     -- e.g. the folio number
);

CREATE INDEX IF NOT EXISTS eventos_reporte ON eventos (reporte);

-- Short-lived rate-limit log. IP hashes are deleted after 24 hours.
CREATE TABLE IF NOT EXISTS limites_ip (
  ip TEXT NOT NULL,
  fecha INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS limites_ip_fecha ON limites_ip (ip, fecha);

-- Short public comments per zone. Text only, no accounts; the browser id is a salted hash.
CREATE TABLE IF NOT EXISTS comentarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zona TEXT NOT NULL,           -- H3 cell, same as reportes.zona
  ciudad TEXT NOT NULL,
  texto TEXT NOT NULL,
  fecha INTEGER NOT NULL,
  navegador TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS comentarios_zona ON comentarios (zona, fecha);
CREATE INDEX IF NOT EXISTS comentarios_navegador ON comentarios (navegador, fecha);

-- Each time a person reports again in the same zone and service, their own report is updated
-- instead of creating a new one. Every change is kept here with its time.
CREATE TABLE IF NOT EXISTS cambios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporte TEXT NOT NULL REFERENCES reportes (id),
  estado TEXT NOT NULL,
  tipo TEXT NOT NULL,
  fecha INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS cambios_reporte ON cambios (reporte);

-- One row per day the summary was posted to Facebook, so a repeated cron run doesn't post twice.
CREATE TABLE IF NOT EXISTS publicaciones (
  dia TEXT PRIMARY KEY,
  fecha INTEGER NOT NULL
);
