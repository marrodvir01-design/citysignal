// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latLngToCell, isValidCell, getResolution } from 'h3-js';
import { csvRows, titleCase, zoneNames } from '../scripts/zone-names.mjs';

test('titleCase keeps roman numerals, acronyms and small words', () => {
  assert.equal(titleCase('VILLAS DE SAN MIGUEL III'), 'Villas de San Miguel III');
  assert.equal(titleCase('VAMOS TAMAULIPAS (ITAVU)'), 'Vamos Tamaulipas (ITAVU)');
  assert.equal(titleCase('VOLUNTAD Y TRABAJO 1 (AMÉRICO VILLARREAL GUERRA)'), 'Voluntad y Trabajo 1 (Américo Villarreal Guerra)');
  assert.equal(titleCase('FRANCISCO I. MADERO'), 'Francisco I. Madero');
});

test('zoneNames picks the colonia with most businesses and needs at least 3', () => {
  const at = (colonia, dLat = 0) => ({ lat: 27.4774 + dLat, lng: -99.5089, colonia });
  const names = zoneNames([at('CENTRO'), at('CENTRO'), at('CENTRO'), at('JARDÍN'), at('VIVEROS', 0.05), at('VIVEROS', 0.05)], 8);
  assert.equal(names[latLngToCell(27.4774, -99.5089, 8)], 'Centro');
  assert.equal(names[latLngToCell(27.5274, -99.5089, 8)], undefined);
});

test('zoneNames treats spellings that differ only in accents as one colonia', () => {
  const at = (colonia) => ({ lat: 27.4774, lng: -99.5089, colonia });
  const names = zoneNames([at('VALLES DE ANAHUAC'), at('VALLES DE ANÁHUAC'), at('VALLES DE ANAHUAC'), at('CENTRO'), at('CENTRO')], 8);
  assert.equal(names[latLngToCell(27.4774, -99.5089, 8)], 'Valles de Anáhuac');
});

test('csvRows reads quoted DENUE fields', () => {
  const rows = [...csvRows('"A","B"\n"x, y","say ""hi"""\n')];
  assert.deepEqual(rows[1], ['x, y', 'say "hi"']);
});

test('bundled zone names are valid zones at the instance resolution', () => {
  const instance = JSON.parse(readFileSync(new URL('../config/instance.json', import.meta.url)));
  const file = JSON.parse(readFileSync(new URL('../config/zone-names/nuevo-laredo.json', import.meta.url)));
  assert.match(file.source, /INEGI/);
  for (const [zone, name] of Object.entries(file.names)) {
    assert.ok(isValidCell(zone) && getResolution(zone) === instance.h3Resolution, zone);
    assert.ok(name.length > 1);
  }
});
