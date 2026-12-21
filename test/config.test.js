// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cityForPoint } from '../shared/geo.js';
import { checkBrowserLimits, cleanFolio, eventAllowed } from '../shared/reports.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const instance = read('config/instance.json');
const cities = instance.cities.map((id) => read(`config/cities/${id}.json`));

function keys(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

test('every language has the same texts', () => {
  const [first, ...rest] = instance.locales.map((l) => keys(read(`locales/${l}.json`)).sort());
  for (const other of rest) assert.deepEqual(other, first);
});

test('the river splits the two Laredos', () => {
  assert.equal(cityForPoint([-99.525, 27.478], cities), 'nuevo-laredo');
  assert.equal(cityForPoint([-99.51, 27.49], cities), 'nuevo-laredo');
  assert.equal(cityForPoint([-99.48, 27.53], cities), 'laredo-tx');
  assert.equal(cityForPoint([-99.49, 27.58], cities), 'laredo-tx');
  assert.equal(cityForPoint([-100.3, 25.67], cities), null); // Monterrey is outside
});

test('browser limits: 3 a day, 1 per service and zone', () => {
  const limits = instance.limits;
  const r = (service, zone) => ({ service, zone });
  assert.equal(checkBrowserLimits([], r('agua', 'a'), limits), null);
  assert.equal(checkBrowserLimits([r('agua', 'a')], r('agua', 'a'), limits), 'limit_zone');
  assert.equal(checkBrowserLimits([r('agua', 'a')], r('luz', 'a'), limits), null);
  assert.equal(checkBrowserLimits([r('agua', 'a'), r('luz', 'b'), r('agua', 'c')], r('drenaje', 'd'), limits), 'limit_daily');
});

test('folio and event rules', () => {
  assert.equal(cleanFolio(' 072-123456 '), '072-123456');
  assert.equal(cleanFolio('<script>'), null);
  assert.equal(eventAllowed({ type: 'positive' }, 'metoo'), false);
  assert.equal(eventAllowed({ type: 'problem', resolvedAt: 1 }, 'metoo'), false);
  assert.equal(eventAllowed({ type: 'problem', resolvedAt: 1 }, 'still_broken'), true);
  assert.equal(eventAllowed({ type: 'status' }, 'hack'), false);
});
