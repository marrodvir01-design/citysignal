# Add a city · Agregar una ciudad

**English** · [Español](#español)

Cities, services and texts live in configuration files. Adding a city needs no code.

1. Copy `config/cities/laredo-tx.json` to `config/cities/<your-city>.json` and change:
   - `id`, `name`, `country`, `defaultLocale`, `timezone` (an IANA name such as `America/Mexico_City`).
   - `agencies`: who handles each service (`null` when unknown).
   - `folioLabel`: the name of the official ticket number (for example `072`), or `null`.
   - `officialChannels`: how to report to the authorities. Each channel lists its `services`, a `name`, an optional `phone` (with `phoneLabel` for display) and `web` link, the `folioLabel` of its ticket number, and per language a few `steps` and the `needs` people should have at hand.
   - `boundary`: a GeoJSON polygon of the city, as `[longitude, latitude]` pairs.
2. Add the city id to `cities` in `config/instance.json`, and set `name`, `map.center` and `map.zoom` for your instance.
3. Add the city name under `cities` in every file in `locales/`.
4. Run `npm test` and `npm run demo`.

To add a service (internet, gas, street lights…), add it to `config/services.json` with its states. Each state has a `type`: `status` (an outage today, counts for 72 hours), `problem` (stays open until people say it is fixed) or `positive` (the service is back). Any report stops counting on the map after 30 days (`reportMaxDays` in `config/instance.json`) and stays in its history. Then add its texts under `services` and `states` in each locale. `npm run build` fails and names what is missing.

To add a language, copy `locales/en.json`, translate it and add its code to `locales` in `config/instance.json`.

---

## Español

Ciudades, servicios y textos viven en archivos de configuración. Agregar una ciudad no requiere programar.

1. Copia `config/cities/laredo-tx.json` a `config/cities/<tu-ciudad>.json` y cambia:
   - `id`, `name`, `country`, `defaultLocale`, `timezone` (un nombre IANA como `America/Mexico_City`).
   - `agencies`: quién atiende cada servicio (`null` si no se sabe).
   - `folioLabel`: el nombre del número de reporte oficial (por ejemplo `072`), o `null`.
   - `officialChannels`: cómo reportar a la autoridad. Cada canal lleva sus `services`, un `name`, un `phone` opcional (con `phoneLabel` para mostrarlo) y un enlace `web`, el `folioLabel` de su folio y, por idioma, unos cuantos `steps` y los `needs` que la gente debe tener a la mano.
   - `boundary`: un polígono GeoJSON de la ciudad, en pares `[longitud, latitud]`.
2. Agrega el id de la ciudad a `cities` en `config/instance.json`, y ajusta `name`, `map.center` y `map.zoom` de tu instancia.
3. Agrega el nombre de la ciudad en `cities` de cada archivo en `locales/`.
4. Corre `npm test` y `npm run demo`.

Para agregar un servicio (internet, gas, alumbrado…), agrégalo a `config/services.json` con sus estados. Cada estado tiene un `type`: `status` (una falla de hoy, cuenta 72 horas), `problem` (sigue abierto hasta que la gente diga que se arregló) o `positive` (ya hay servicio). Todo reporte deja de contar en el mapa a los 30 días (`reportMaxDays` en `config/instance.json`) y se queda en su historial. Luego agrega sus textos en `services` y `states` de cada idioma. `npm run build` falla y dice qué falta.

Para agregar un idioma, copia `locales/en.json`, tradúcelo y agrega su código a `locales` en `config/instance.json`.
