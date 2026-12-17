// One-time helper: names the map zones of a city after the colonia (neighborhood) that most
// businesses in each zone list as their address in INEGI's business directory (DENUE).
// It is run by hand when the names need refreshing; the page itself only reads the result.
//
//   node scripts/zone-names.mjs nuevo-laredo path/to/denue_inegi_28_.csv 027 "DENUE 11/2026"
//
// Writes config/zone-names/<city>.json. Source: INEGI, DENUE (free-use terms, credit required).
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latLngToCell } from 'h3-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIN_BUSINESSES = 3; // fewer than this in a zone: keep the zone code
const MIN_TOP = 2; // the winning colonia needs at least this many businesses

/** Minimal CSV reader for DENUE files (quoted fields, "" escapes). */
export function* csvRows(text) {
  let i = 0;
  while (i < text.length) {
    const row = [];
    let field = '';
    let quoted = false;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
        } else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { i++; break; }
      else if (ch !== '\r') field += ch;
    }
    row.push(field);
    yield row;
  }
}

const key = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e']);

/** "VILLAS DE SAN MIGUEL III" -> "Villas de San Miguel III" */
export function titleCase(name) {
  return name
    .toLowerCase()
    .split(' ')
    .map((w, i) => {
      if (/^(i{1,3}|iv|v|vi{0,3}|ix|x)\.?$/.test(w) || /^\(.*\)$/.test(w) || w === 'ffcc') return w.toUpperCase();
      if (i > 0 && SMALL.has(w)) return w;
      const lead = w.startsWith('(') ? 1 : 0;
      return w.slice(0, lead) + w.charAt(lead).toUpperCase() + w.slice(lead + 1);
    })
    .join(' ');
}

/**
 * Picks a name per zone from [{lat, lng, colonia}] businesses.
 * Spellings that differ only in accents count as one colonia; the accented spelling is shown.
 */
export function zoneNames(businesses, resolution) {
  const zones = new Map();
  const spellings = new Map();
  for (const b of businesses) {
    const name = (b.colonia || '').replace(/\s+/g, ' ').trim();
    if (!name || /^NINGUNO$/i.test(name) || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) continue;
    const zone = latLngToCell(b.lat, b.lng, resolution);
    const counts = zones.get(zone) || new Map();
    counts.set(key(name), (counts.get(key(name)) || 0) + 1);
    zones.set(zone, counts);
    const best = spellings.get(key(name));
    if (!best || name.length > best.length || (name !== key(name) && best === key(best))) spellings.set(key(name), name);
  }
  const names = {};
  for (const [zone, counts] of [...zones].sort(([a], [b]) => a.localeCompare(b))) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const [topKey, top] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (total >= MIN_BUSINESSES && top >= MIN_TOP) names[zone] = titleCase(spellings.get(topKey));
  }
  return names;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cityId, csvPath, municipio, edition] = process.argv.slice(2);
  if (!cityId || !csvPath || !municipio) {
    console.error('Usage: node scripts/zone-names.mjs <city> <denue.csv> <cve_mun> [edition]');
    process.exit(1);
  }
  const instance = JSON.parse(readFileSync(join(root, 'config/instance.json'), 'utf8'));
  // DENUE CSVs are Windows-1252.
  const text = new TextDecoder('windows-1252').decode(readFileSync(csvPath));
  const rows = csvRows(text);
  const header = rows.next().value;
  const col = (name) => header.indexOf(name);
  const [iMun, iName, iLat, iLng] = ['CVE_MUN', 'NOMB_ASENT', 'LATITUD', 'LONGITUD'].map(col);
  const businesses = [];
  for (const r of rows) {
    if (parseInt(r[iMun], 10) !== parseInt(municipio, 10)) continue;
    businesses.push({ lat: parseFloat(r[iLat]), lng: parseFloat(r[iLng]), colonia: r[iName] });
  }
  const names = zoneNames(businesses, instance.h3Resolution);
  const out = {
    source: `Fuente: INEGI, ${edition || 'DENUE'}`,
    note: 'Each zone shows the colonia that most businesses in it list in their address (processed by CitySignal, not by INEGI).',
    names,
  };
  writeFileSync(join(root, `config/zone-names/${cityId}.json`), JSON.stringify(out, null, 1) + '\n');
  console.log(`${Object.keys(names).length} zones named from ${businesses.length} businesses`);
}
