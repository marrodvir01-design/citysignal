import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDailyPost, localDate, localHour } from '../shared/dailypost.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const services = read('config/services.json');
const es = read('locales/es.json');
const cities = [read('config/cities/nuevo-laredo.json'), read('config/cities/laredo-tx.json')];
const now = Date.UTC(2026, 11, 12, 13, 0);
const HOUR = 3600 * 1000;
const options = {
  title: 'Semáforo Laredo',
  cities,
  services,
  names: { cities: es.cities, services: es.services },
  timezone: 'America/Matamoros',
  url: 'https://semaforolaredo.pages.dev',
};
const report = (zone, state, type, hoursAgo, city = 'nuevo-laredo', service = 'agua') => ({
  id: `${zone}-${state}-${hoursAgo}`, city, service, state, type, zone,
  createdAt: now - hoursAgo * HOUR, updatedAt: null, confirmations: 0, stillBroken: 0,
});

test('7 AM in Nuevo Laredo is 13:00 UTC in winter and 12:00 UTC in summer', () => {
  assert.equal(localHour(Date.UTC(2026, 11, 12, 13, 0), 'America/Matamoros'), 7);
  assert.equal(localHour(Date.UTC(2026, 6, 12, 12, 0), 'America/Matamoros'), 7);
  assert.equal(localDate(Date.UTC(2026, 11, 12, 13, 0), 'America/Matamoros'), '2026-12-12');
});

test('the post names each city, the zones with failures and the link', () => {
  const reports = [
    ...['a', 'b', 'c', 'd', 'e'].map((x, i) => report('8848c0a0ffffff', 'sin_agua', 'status', i + 1)),
    report('8848c0a1ffffff', 'agua_bien', 'positive', 2),
  ];
  // five different people in the same zone
  reports.slice(0, 5).forEach((r, i) => (r.id = `r${i}`));
  const text = buildDailyPost(reports, now, options);
  assert.match(text, /^🚦 Semáforo Laredo, Sábado, 12 de diciembre/);
  assert.match(text, /Nuevo Laredo: /);
  assert.match(text, /💧 Agua: 1 zona con muchas fallas/);
  assert.match(text, /⚪ Laredo, Texas: Sin reportes recientes/);
  assert.match(text, /https:\/\/semaforolaredo\.pages\.dev$/);
});

test('a city whose reports are all fine is green', () => {
  const text = buildDailyPost([report('8848c0a1ffffff', 'agua_bien', 'positive', 2, 'laredo-tx')], now, options);
  assert.match(text, /🟢 Laredo, Texas: Bien\n💧 Agua: bien/);
});
