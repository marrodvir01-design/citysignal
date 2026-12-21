// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeReports, cityColor, citySummary, isActive, shouldResolve, zoneColor } from '../shared/semaforo.js';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 11, 11, 12);
let n = 0;
const report = (over = {}) => ({
  id: `r${++n}`, city: 'nuevo-laredo', service: 'agua', state: 'sin_agua', type: 'status',
  zone: 'z1', createdAt: now - HOUR, folio: null, resolvedAt: null, confirmations: 0, ...over,
});
const many = (k, over) => Array.from({ length: k }, () => report(over));

test('status reports stop counting after 72 hours', () => {
  assert.equal(isActive(report({ createdAt: now - 71 * HOUR }), now), true);
  assert.equal(isActive(report({ createdAt: now - 72 * HOUR }), now), false);
});

test('a later "it is back" report mixes in instead of erasing the outage, which still ends at 72 hours', () => {
  const outage = report({ createdAt: now - 5 * HOUR });
  const back = report({ type: 'positive', state: 'ya_tengo_agua', createdAt: now - HOUR });
  assert.equal(activeReports([outage, back], now).length, 1);
  assert.equal(zoneColor([outage, back], now), 'lime');
  assert.equal(zoneColor([{ ...outage, createdAt: now - 72 * HOUR }, back], now), 'green');
});

test('unconfirmed problems expire after 14 days; confirmed ones stay open', () => {
  const old = { type: 'problem', state: 'fuga', createdAt: now - 15 * DAY };
  assert.equal(isActive(report(old), now), false);
  assert.equal(isActive(report({ ...old, confirmations: 2 }), now), true);
  assert.equal(isActive(report({ ...old, folio: '123456' }), now), true);
  assert.equal(isActive(report({ ...old, folio: '123456', resolvedAt: now - DAY }), now), false);
});

test('zone color comes from the share of bad reports, capped by how many bad reports there are', () => {
  const fine = (k) => many(k, { type: 'positive', state: 'agua_bien' });
  assert.equal(zoneColor(fine(3), now), 'green');
  assert.equal(zoneColor([...many(1), ...fine(4)], now), 'green'); // 20%
  assert.equal(zoneColor([...many(1), ...fine(3)], now), 'lime'); // 25%
  assert.equal(zoneColor([...many(1), ...fine(1)], now), 'lime'); // 50%
  assert.equal(zoneColor([...many(2), ...fine(1)], now), 'yellow'); // 67%
  assert.equal(zoneColor([...many(4), ...fine(1)], now), 'orange'); // 80%
  assert.equal(zoneColor(many(1), now), 'yellow'); // 100%, but one report alone
  assert.equal(zoneColor(many(3), now), 'orange');
  assert.equal(zoneColor(many(5), now), 'red');
  assert.equal(zoneColor([...many(9), ...fine(1)], now), 'red'); // 90%
  assert.equal(zoneColor([], now), 'none');
});

test('every report stops counting on the map after a month, even with a folio', () => {
  const leak = (days) =>
    report({ type: 'problem', state: 'fuga', createdAt: now - days * DAY, folio: '1234' });
  assert.equal(isActive(leak(29), now), true);
  assert.equal(isActive(leak(30), now), false);
  const zone = [1, 2, 3, 4, 5].map(() => leak(29));
  assert.equal(zoneColor(zone, now), 'red');
  assert.equal(zoneColor(zone.map((r) => ({ ...r, createdAt: now - 31 * DAY })), now), 'none');
  assert.equal(zoneColor(many(3, { createdAt: now - 4 * DAY }), now), 'green'); // outages expired
});

test('green when the reports say the service is fine, or the failures were fixed', () => {
  const back = many(4, { type: 'positive', state: 'ya_tengo_agua' });
  assert.equal(zoneColor([report({ createdAt: now - 3 * HOUR }), ...back], now), 'green'); // 1 of 5 = 20%
  const fixed = report({ type: 'problem', state: 'fuga', createdAt: now - 10 * DAY, resolvedAt: now - 5 * DAY });
  assert.equal(zoneColor([fixed], now), 'green');
});

test('city color goes by majority of its zones', () => {
  const colors = (list) => new Map(list.map((c, i) => [String(i), c]));
  // One orange and a few yellow-green among mostly green zones: green (what the map shows).
  assert.equal(cityColor(colors(['orange', 'lime', 'lime', 'lime', ...Array(10).fill('green')])), 'green');
  assert.equal(cityColor(colors(['red', ...Array(9).fill('green')])), 'green');
  assert.equal(cityColor(colors(['yellow', 'orange', 'green', 'lime'])), 'yellow');
  assert.equal(cityColor(colors(['red', 'red', 'yellow', 'green'])), 'red');
  assert.equal(cityColor(colors(['red', 'yellow', 'yellow', 'green'])), 'yellow');
  assert.equal(cityColor(colors(['yellow', 'green'])), 'yellow');
  assert.equal(cityColor(colors(['green', 'none'])), 'green');
  assert.equal(cityColor(colors([])), 'green');
});

test('city summary filters by city and service', () => {
  const reports = [...many(5, { zone: 'a' }), ...many(5, { zone: 'b', city: 'laredo-tx', service: 'luz' })];
  assert.equal(citySummary(reports, 'nuevo-laredo', 'all', now).color, 'red');
  assert.equal(citySummary(reports, 'nuevo-laredo', 'luz', now).color, 'green');
  assert.equal(citySummary(reports, 'laredo-tx', 'luz', now).active, 5);
});

test('a report is resolved by its reporter or by two other people', () => {
  assert.equal(shouldResolve(['me'], 'me'), true);
  assert.equal(shouldResolve(['x'], 'me'), false);
  assert.equal(shouldResolve(['x', 'x'], 'me'), false);
  assert.equal(shouldResolve(['x', 'y'], 'me'), true);
});

test('zone comments are cleaned, limited and refuse links', async () => {
  const { cleanComment } = await import('../shared/reports.js');
  assert.deepEqual(cleanComment('  sin agua   desde ayer '), { text: 'sin agua desde ayer' });
  assert.equal(cleanComment('a').error, 'comment_empty');
  assert.equal(cleanComment('x'.repeat(281)).error, 'comment_too_long');
  assert.equal(cleanComment('mira www.spam.com').error, 'comment_link');
});

test('an updated report counts from the time of its last change', () => {
  const now = Date.UTC(2026, 11, 11, 18);
  const r = { id: 'u', zone: 'z', service: 'agua', type: 'status', createdAt: now - 5 * 24 * 3600e3, updatedAt: now - 3600e3 };
  assert.equal(isActive(r, now, [r]), true);
  const back = { ...r, type: 'positive', updatedAt: now - 600e3 };
  assert.equal(zoneColor([back], now), 'green');
});

test('low pressure counts as half a failure, so alone it paints yellow-green', () => {
  assert.equal(zoneColor(many(1, { state: 'baja_presion' }), now), 'lime');
  assert.equal(zoneColor(many(5, { state: 'baja_presion' }), now), 'lime');
  assert.equal(zoneColor([report({ state: 'baja_presion' }), report({ type: 'positive', state: 'agua_bien' })], now), 'lime');
  assert.equal(zoneColor([report({ state: 'baja_presion' }), report()], now), 'yellow');
});
