// Builds the web app into dist/: app files, shared logic, translations, vendor libraries
// and one config bundle (instance + cities + services). No bundler needed.
// SPDX-License-Identifier: AGPL-3.0-only
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'config'), { recursive: true });
mkdirSync(join(dist, 'vendor'), { recursive: true });

cpSync(join(root, 'app'), dist, { recursive: true });
cpSync(join(root, 'shared'), join(dist, 'shared'), { recursive: true });
cpSync(join(root, 'locales'), join(dist, 'locales'), { recursive: true });

const instance = read('config/instance.json');
const services = read('config/services.json');
const cities = instance.cities.map((id) => read(`config/cities/${id}.json`));
// Optional colonia/neighborhood names per zone (see scripts/zone-names.mjs).
for (const city of cities) {
  const file = `config/zone-names/${city.id}.json`;
  if (!existsSync(join(root, file))) continue;
  const { source, names } = read(file);
  city.zoneNames = names;
  city.zoneNamesSource = source;
}

// Basic checks so a new city or service fails loudly at build time.
const problems = [];
for (const city of cities) {
  if (!city.boundary) problems.push(`city ${city.id} has no boundary`);
}
for (const locale of instance.locales) {
  const strings = read(`locales/${locale}.json`);
  for (const city of cities) if (!strings.cities?.[city.id]) problems.push(`${locale}: missing cities.${city.id}`);
  for (const service of services) {
    if (!strings.services?.[service.id]) problems.push(`${locale}: missing services.${service.id}`);
    for (const state of service.states) {
      if (!strings.states?.[state.id]) problems.push(`${locale}: missing states.${state.id}`);
    }
  }
}
if (problems.length) {
  console.error('Config problems:\n- ' + problems.join('\n- '));
  process.exit(1);
}

writeFileSync(join(dist, 'config', 'bundle.json'), JSON.stringify({ instance, cities, services }));

const vendor = [
  ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'maplibre-gl.js'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'maplibre-gl.css'],
  ['node_modules/h3-js/dist/browser/h3-js.es.js', 'h3-js.es.js'],
];
for (const [from, to] of vendor) cpSync(join(root, from), join(dist, 'vendor', to));

console.log(`Built ${instance.name}: ${cities.length} cities, ${services.length} services -> dist/`);
