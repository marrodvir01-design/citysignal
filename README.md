# CitySignal

**English** · [Español](#español)

CitySignal is a simple, open-source website where residents report public service failures (water, power, drainage and more) in a few taps, with no account and no app. A traffic-light map shows, area by area, whether the city is red, yellow or green, and every report keeps a public history.

It works for any city: cities, services and languages live in configuration files, not in code. The first instance is **Semáforo Laredo**, covering Nuevo Laredo (Mexico) and Laredo, Texas (USA), in Spanish and English.

**Live:** https://semaforolaredo.pages.dev

## What it does

- **Report in a few taps:** the site takes your location, you pick the service and what is happening (no water, low pressure, leak, power out…). No account, no app.
- **Traffic-light map:** each area is colored by the share of bad and good reports, with the number of reports on it. Zooming out joins areas into bigger hexagons.
- **History:** every report keeps its date, agency, official ticket number (folio) and every change of state. Old reports stop counting on the map but stay in the history.
- **Where to report officially:** for each city and service, the site says which agency to call and what they ask for.
- **Daily post:** every morning at 7 AM (Nuevo Laredo time) the map summary can be posted automatically to the project's Facebook page.
- **Open data:** anyone can download all reports as CSV. No personal data is stored.

## Results so far

Semáforo Laredo went live on December 11, 2026. As of December 13, 2026:

- **Reports:** 147 in total, 145 in Nuevo Laredo and 2 in Laredo, Texas.
- **By service (Nuevo Laredo):** 88 water, 31 power and 26 drainage. Both Laredo, Texas reports are about water.
- **Active problems:** 42 in Nuevo Laredo, none in Laredo, Texas.
- **Comments:** 10, across 5 areas of Nuevo Laredo.

These are totals only; the site stores no names, accounts or exact locations.

## How the traffic light works

The city is split into [H3](https://h3geo.org) hexagons of about 0.7 km², so no report points to an exact home. For each hexagon and service:

- An outage (no water, no power, low pressure) counts for **72 hours** after its last change. A later "it's back" report doesn't erase it; it is mixed in, and the outage stops counting when its 72 hours are up.
- A problem (leak, clogged drain, sinkhole) counts until it is marked fixed. If nobody confirms it and it has no folio, it stops counting after 14 days.
- Milder failures (low pressure, voltage changes, cloudy water) count as half a bad report. "My water is fine" counts as a good report.
- Color by share of bad reports: **green** under 25%, yellow-green 25–50%, **yellow** 50–75%, orange over 75% (with 3 or more bad reports), **red** 90% or more (with 5 or more bad reports).
- Each city's banner goes by majority of its zones with reports: **red** when half or more are red, **yellow** when half or more are yellow, orange or red, and **green** otherwise.
- Every report stops counting after 30 days; it stays in the history.
- One live report per person per area and service (by browser, and by IP for 72 hours). Reporting again updates your report instead of adding another.

All of these numbers are in `config/instance.json` and `shared/semaforo.js`.

## How zones get their names

The map splits each city into same-size hexagon zones. Each zone takes the name of the colonia (neighborhood) that most businesses inside it list in their address, taken from a public business directory.

- It is done once: `scripts/zone-names.mjs` reads the directory and writes a fixed file, `config/zone-names/<city>.json`. The page only reads that file and never looks anything up online.
- Spellings that differ only in accents count as the same colonia.
- A zone needs at least 3 businesses, and at least 2 for the winning colonia; otherwise it keeps its code, such as "Zone 1A2B".
- A zone on the edge of two colonias shows only the one with more businesses.
- Any city can do the same with its own directory.

## How it is built

```
Browser ──► Cloudflare Pages (semaforolaredo.pages.dev) ──► Cloudflare Worker "citysignal"
                                                              ├─ serves the website (app/ built into dist/)
                                                              ├─ /api/*  reports, comments, CSV
                                                              ├─ D1 database (SQLite)
                                                              └─ daily cron ──► Facebook Graph API
```

| Folder | What it holds |
| --- | --- |
| `app/` | The website: plain HTML, CSS and JavaScript, no framework. Map with [MapLibre](https://maplibre.org) and free [OpenFreeMap](https://openfreemap.org) tiles |
| `api/` | The API, a Cloudflare Worker (`api/src/index.js`) with a D1 database; `api/schema.sql` creates the tables |
| `shared/` | Code used by both the website and the API: traffic-light rules (`semaforo.js`), report checks, geography, the daily post text |
| `config/` | The instance (`instance.json`), services (`services.json`), one file per city in `config/cities/` (area, agencies, official channels) and colonia names per zone in `config/zone-names/` |
| `locales/` | Texts in each language (`es.json`, `en.json`) |
| `pages/` | A small Cloudflare Pages project that forwards the public address to the Worker |
| `scripts/` | Build (`build.mjs`), the demo server (`serve.mjs`) and the one-time zone naming helper (`zone-names.mjs`) |
| `test/` | Tests (`npm test`, Node's built-in test runner) |
| `docs/` | [Deploying](docs/deploy.md) and [adding a city](docs/add-a-city.md) |

Everything runs on Cloudflare's free plan.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or newer. No accounts needed.

```bash
npm install
npm run demo      # website only, sample data saved in your browser: http://localhost:8080
npm run dev       # website + API + local database: http://localhost:8787
npm test
```

## Deploy your own

See [docs/deploy.md](docs/deploy.md). Optional settings in the Worker:

- `HASH_SALT` (secret): random text used to hash browser ids and IPs.
- `TURNSTILE_SECRET` (secret): turns on Cloudflare's bot check.
- `FB_PAGE_ID` (variable) and `FB_PAGE_TOKEN` (secret): turn on the daily Facebook post. Without them nothing is posted. `GET /api/daily-post` shows the text it would post.

## Contributing

Help is welcome, whether you code or not.

- **Report a bug or suggest an idea:** open an [issue](../../issues). Screenshots and the city/area help a lot.
- **Add your city:** follow [docs/add-a-city.md](docs/add-a-city.md); it is mostly configuration.
- **Translate:** add or improve a file in `locales/`.
- **Code:** fork the repository, make a branch, run `npm test`, and open a pull request explaining what changes for the person using the map. Keep it simple: no frameworks, no accounts, nothing that costs money to run.

## Data sources

<sub>Nuevo Laredo colonia names: Fuente: INEGI, DENUE 11/2026, processed by CitySignal (not endorsed by INEGI).</sub>

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). If you run a modified version for others, you must share your changes.

---

## Español

CitySignal es una web sencilla de código abierto donde la ciudadanía reporta fallas de servicios (agua, luz, drenaje y otros) en unos cuantos toques, sin cuenta y sin app. Un mapa semáforo muestra por zona si la ciudad está en rojo, amarillo o verde, y cada reporte guarda un historial público.

Sirve para cualquier ciudad: ciudades, servicios e idiomas viven en archivos de configuración, no en el código. La primera instancia es **Semáforo Laredo**, para Nuevo Laredo (México) y Laredo, Texas (EE. UU.), en español e inglés.

**En línea:** https://semaforolaredo.pages.dev

## Qué hace

- **Reportar en unos cuantos toques:** la web toma tu ubicación, eliges el servicio y qué pasa (sin agua, baja presión, fuga, sin luz…). Sin cuenta y sin app.
- **Mapa semáforo:** cada zona se pinta según cuántos reportes son malos y cuántos buenos, con el número de reportes encima. Al alejar el mapa, las zonas se juntan en hexágonos más grandes.
- **Historial:** cada reporte guarda su fecha, dependencia, folio oficial y cada cambio de estado. Los reportes viejos dejan de contar en el mapa pero quedan en el historial.
- **A quién reportar oficialmente:** para cada ciudad y servicio, la web dice a qué dependencia llamar y qué datos piden.
- **Post diario:** cada mañana a las 7 am (hora de Nuevo Laredo) el resumen del mapa se puede publicar solo en la página de Facebook del proyecto.
- **Datos abiertos:** cualquiera puede descargar todos los reportes en CSV. No se guardan datos personales.

## Resultados hasta ahora

Semáforo Laredo está en línea desde el 11 de diciembre de 2026. Al 13 de diciembre de 2026:

- **Reportes:** 147 en total, 145 en Nuevo Laredo y 2 en Laredo, Texas.
- **Por servicio (Nuevo Laredo):** 88 de agua, 31 de luz y 26 de drenaje. Los 2 de Laredo, Texas son de agua.
- **Fallas activas:** 42 en Nuevo Laredo, ninguna en Laredo, Texas.
- **Comentarios:** 10, en 5 zonas de Nuevo Laredo.

Son solo totales; la web no guarda nombres, cuentas ni ubicaciones exactas.

## Cómo funciona el semáforo

La ciudad se divide en hexágonos [H3](https://h3geo.org) de unos 0.7 km², para que ningún reporte muestre una casa exacta. En cada hexágono y servicio:

- Una falla (sin agua, sin luz, baja presión) cuenta **72 horas** desde su último cambio. Un reporte posterior de "ya tengo" no la borra: se mezcla, y la falla deja de contar cuando se cumplen sus 72 horas.
- Un problema (fuga, drenaje tapado, hundimiento) cuenta hasta que se marca como arreglado. Si nadie lo confirma y no tiene folio, deja de contar a los 14 días.
- Las fallas leves (baja presión, variaciones de voltaje, agua turbia) cuentan como medio reporte malo. "Mi agua está bien" cuenta como reporte bueno.
- Color según el porcentaje de reportes malos: **verde** menos de 25%, verde amarillento 25 a 50%, **amarillo** 50 a 75%, naranja más de 75% (con 3 o más reportes malos), **rojo** 90% o más (con 5 o más reportes malos).
- El cuadro de cada ciudad va por mayoría de sus zonas con reportes: **rojo** si la mitad o más están en rojo, **amarillo** si la mitad o más están en amarillo, naranja o rojo, y **verde** en otro caso.
- Todo reporte deja de contar a los 30 días y queda en el historial.
- Un reporte vivo por persona en cada zona y servicio (por navegador, y por IP durante 72 horas). Si vuelves a reportar, se actualiza tu reporte en vez de sumar otro.

Todos estos números están en `config/instance.json` y `shared/semaforo.js`.

## Cómo se nombran las zonas

El mapa divide cada ciudad en zonas de hexágonos del mismo tamaño. Cada zona toma el nombre de la colonia que más negocios de esa zona ponen en su dirección, tomado de un directorio público de negocios.

- Se hace una sola vez: `scripts/zone-names.mjs` lee el directorio y escribe un archivo fijo, `config/zone-names/<ciudad>.json`. La página solo lee ese archivo y no consulta nada en internet.
- Los nombres que solo cambian en acentos cuentan como la misma colonia.
- Una zona necesita al menos 3 negocios, y al menos 2 de la colonia ganadora; si no, se queda con su código, como "Zona 1A2B".
- Una zona en la orilla de dos colonias muestra solo la que tiene más negocios.
- Cualquier ciudad puede hacer lo mismo con su propio directorio.

## Cómo está hecho

```
Navegador ──► Cloudflare Pages (semaforolaredo.pages.dev) ──► Cloudflare Worker "citysignal"
                                                                ├─ sirve la web (app/ armada en dist/)
                                                                ├─ /api/*  reportes, comentarios, CSV
                                                                ├─ base de datos D1 (SQLite)
                                                                └─ cron diario ──► Graph API de Facebook
```

| Carpeta | Qué tiene |
| --- | --- |
| `app/` | La web: HTML, CSS y JavaScript simples, sin framework. Mapa con [MapLibre](https://maplibre.org) y mosaicos gratis de [OpenFreeMap](https://openfreemap.org) |
| `api/` | La API, un Cloudflare Worker (`api/src/index.js`) con base de datos D1; `api/schema.sql` crea las tablas |
| `shared/` | Código que usan la web y la API: reglas del semáforo (`semaforo.js`), validaciones, geografía y el texto del post diario |
| `config/` | La instancia (`instance.json`), los servicios (`services.json`), un archivo por ciudad en `config/cities/` (área, dependencias, canales oficiales) y los nombres de colonia por zona en `config/zone-names/` |
| `locales/` | Los textos de cada idioma (`es.json`, `en.json`) |
| `pages/` | Un proyecto pequeño de Cloudflare Pages que pasa la dirección pública al Worker |
| `scripts/` | El armado (`build.mjs`), el servidor de demostración (`serve.mjs`) y la herramienta para nombrar zonas, que se corre una sola vez (`zone-names.mjs`) |
| `test/` | Pruebas (`npm test`, con el corredor de pruebas de Node) |
| `docs/` | [Publicar](docs/deploy.md) y [agregar una ciudad](docs/add-a-city.md) |

Todo corre en el plan gratis de Cloudflare.

## Correrlo en tu computadora

Necesitas [Node.js](https://nodejs.org) 20 o más reciente. No pide cuentas.

```bash
npm install
npm run demo      # solo la web, datos de ejemplo guardados en tu navegador: http://localhost:8080
npm run dev       # web + API + base de datos local: http://localhost:8787
npm test
```

## Publicar tu propia versión

Ve [docs/deploy.md](docs/deploy.md). Ajustes opcionales en el Worker:

- `HASH_SALT` (secreto): texto al azar para ocultar los ids de navegador y las IP.
- `TURNSTILE_SECRET` (secreto): activa la verificación contra bots de Cloudflare.
- `FB_PAGE_ID` (variable) y `FB_PAGE_TOKEN` (secreto): activan el post diario en Facebook. Sin ellos no se publica nada. `GET /api/daily-post` muestra el texto que publicaría.

## Cómo ayudar

Cualquier ayuda sirve, programes o no.

- **Reportar un error o proponer una idea:** abre un [issue](../../issues). Capturas de pantalla y la ciudad o zona ayudan mucho.
- **Agregar tu ciudad:** sigue [docs/add-a-city.md](docs/add-a-city.md); casi todo es configuración.
- **Traducir:** agrega o mejora un archivo en `locales/`.
- **Código:** haz un fork, crea una rama, corre `npm test` y abre un pull request que explique qué cambia para quien usa el mapa. Que siga siendo sencillo: sin frameworks, sin cuentas y sin nada que cueste dinero mantener.

## Fuentes de datos

<sub>Nombres de colonias de Nuevo Laredo: Fuente: INEGI, DENUE 11/2026, procesado por CitySignal (no lo respalda el INEGI).</sub>

## Licencia

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Si ofreces a otros una versión modificada, tienes que compartir tus cambios.
