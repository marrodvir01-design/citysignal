# CitySignal

**English** · [Español](#español)

CitySignal is a simple, open-source website where residents report public service failures (water, power, drainage and more) in a few taps, with no account and no app. A traffic-light map shows, area by area, whether the city is red, yellow or green, and every report keeps a public history.

It works for any city: cities, services and languages live in configuration files, not in code. The first local instance is **Semáforo Laredo**, covering Nuevo Laredo (Mexico) and Laredo, Texas (USA), in Spanish and English.

## What it is for

- Report an outage or a problem in three taps: location, service and status.
- See at a glance, or in a screenshot, whether the city is red or green.
- Keep a record of each report: date, agency, official ticket number and how long it has been open.
- Give journalists and neighbors data they can share, with no personal information.

## Status

First version (0.1). It works locally with no accounts: report in three taps, traffic-light map by area, a page with the history of every report, numbers, data download and a share image. It is not online yet.

## Try it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run demo
```

Open http://localhost:8080. Demo mode needs no server or database: sample reports and yours are saved only in your browser.

To run the full version with the API and a local database (still no account needed):

```bash
npm run dev
```

Open http://localhost:8787. Tests: `npm test`.

## How it is built

| Folder | What it holds |
| --- | --- |
| `app/` | The website: plain HTML, CSS and JavaScript, no framework |
| `api/` | The API, a Cloudflare Worker with a D1 (SQLite) database; `api/schema.sql` is the database |
| `shared/` | Traffic-light rules and checks used by both the website and the API |
| `config/` | The instance (`instance.json`), services (`services.json`) and one file per city in `config/cities/` |
| `locales/` | Texts in each language (`es.json`, `en.json`) |

The map uses [MapLibre](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) tiles (free, no key) and [H3](https://h3geo.org) hexagons of about 0.7 km², so no report shows an exact home. To add a city, see [docs/add-a-city.md](docs/add-a-city.md).

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).

---

## Español

CitySignal es una web sencilla de código abierto donde la ciudadanía reporta fallas de servicios (agua, luz, drenaje y otros) en unos cuantos toques, sin cuenta y sin app. Un mapa semáforo muestra por zona si la ciudad está en rojo, amarillo o verde, y cada reporte guarda un historial público.

Sirve para cualquier ciudad: ciudades, servicios e idiomas viven en archivos de configuración, no en el código. La primera instancia local es **Semáforo Laredo**, para Nuevo Laredo (México) y Laredo, Texas (EE. UU.), en español e inglés.

## Para qué sirve

- Reportar una falla o un problema en tres toques: ubicación, servicio y estado.
- Ver de un vistazo, o en una captura de pantalla, si la ciudad está en rojo o en verde.
- Llevar el historial de cada reporte: fecha, dependencia, folio oficial y cuánto tiempo lleva abierto.
- Dar a periodistas y vecinos datos que pueden compartir, sin información personal.

## Estado

Primera versión (0.1). Funciona en local sin cuentas: reporte en tres toques, mapa semáforo por zona, página con el historial de cada reporte, cifras, descarga de datos e imagen para compartir. Todavía no está en línea.

## Pruébalo

Necesitas [Node.js](https://nodejs.org) 20 o más reciente.

```bash
npm install
npm run demo
```

Abre http://localhost:8080. El modo de demostración no necesita servidor ni base de datos: los reportes de ejemplo y los tuyos se guardan solo en tu navegador.

Para correr la versión completa con la API y una base de datos local (tampoco pide cuenta):

```bash
npm run dev
```

Abre http://localhost:8787. Pruebas: `npm test`.

## Cómo está hecho

| Carpeta | Qué tiene |
| --- | --- |
| `app/` | La web: HTML, CSS y JavaScript simples, sin framework |
| `api/` | La API, un Cloudflare Worker con base de datos D1 (SQLite); `api/schema.sql` es la base |
| `shared/` | Reglas del semáforo y validaciones que usan la web y la API |
| `config/` | La instancia (`instance.json`), los servicios (`services.json`) y un archivo por ciudad en `config/cities/` |
| `locales/` | Los textos de cada idioma (`es.json`, `en.json`) |

El mapa usa [MapLibre](https://maplibre.org) con mosaicos de [OpenFreeMap](https://openfreemap.org) (gratis, sin llave) y hexágonos [H3](https://h3geo.org) de unos 0.7 km², para que ningún reporte muestre una casa exacta. Para agregar una ciudad, ve [docs/add-a-city.md](docs/add-a-city.md).

## Licencia

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).
