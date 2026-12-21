// Sample reports for demo mode, so the map shows every color before anyone reports.
// They are made up and only live in the visitor's browser.
// SPDX-License-Identifier: AGPL-3.0-only

import { latLngToCell } from '../vendor/h3-js.es.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// [city, lng, lat, service, state, type, hoursAgo]
const SAMPLE = [
  // Nuevo Laredo: a red zone with many water outages
  ...Array.from({ length: 6 }, (_, i) => ['nuevo-laredo', -99.525, 27.478, 'agua', 'sin_agua', 'status', 4 + i * 5]),
  // a yellow zone with low pressure
  ...Array.from({ length: 3 }, (_, i) => ['nuevo-laredo', -99.55, 27.455, 'agua', 'baja_presion', 'status', 10 + i * 8]),
  // a green zone: power went out and came back
  ['nuevo-laredo', -99.57, 27.5, 'luz', 'sin_luz', 'status', 9],
  ['nuevo-laredo', -99.57, 27.5, 'luz', 'ya_tengo_luz', 'positive', 3],
  ['nuevo-laredo', -99.57, 27.5, 'luz', 'ya_tengo_luz', 'positive', 2],
  // a single report: no color yet
  ['nuevo-laredo', -99.51, 27.49, 'drenaje', 'tapado', 'problem', 70],
  // Laredo, TX: a yellow zone
  ['laredo-tx', -99.48, 27.53, 'luz', 'sin_luz', 'status', 6],
  ['laredo-tx', -99.48, 27.53, 'luz', 'variaciones', 'status', 20],
  // a green zone where people said water is back
  ['laredo-tx', -99.49, 27.58, 'agua', 'ya_tengo_agua', 'positive', 12],
];

export function seedReports(bundle, now) {
  const res = bundle.instance.h3Resolution;
  const agencyOf = (city, service) => bundle.cities.find((c) => c.id === city)?.agencies?.[service] || null;
  let n = 0;
  const reports = SAMPLE.map(([city, lng, lat, service, state, type, hoursAgo]) => {
    n += 1;
    const createdAt = now - hoursAgo * HOUR;
    return {
      id: `demo${n}`,
      city,
      service,
      state,
      type,
      zone: latLngToCell(lat, lng, res),
      createdAt,
      folio: null,
      agency: agencyOf(city, service),
      resolvedAt: null,
      reporter: `demo-browser-${n}`,
      events: [{ type: 'created', at: createdAt, browser: `demo-browser-${n}` }],
    };
  });

  // A leak open for 38 days, with an official ticket, where the agency said it was fixed
  // and neighbors say it is not: red even though it is a single report.
  const leakCreated = now - 38 * DAY;
  reports.push({
    id: 'demo-fuga',
    city: 'nuevo-laredo',
    service: 'agua',
    state: 'fuga',
    type: 'problem',
    zone: latLngToCell(27.43, -99.535, res),
    createdAt: leakCreated,
    folio: '123456',
    agency: agencyOf('nuevo-laredo', 'agua'),
    resolvedAt: null,
    reporter: 'demo-browser-fuga',
    events: [
      { type: 'created', at: leakCreated, browser: 'demo-browser-fuga' },
      { type: 'metoo', at: leakCreated + 2 * HOUR, browser: 'demo-browser-a' },
      { type: 'metoo', at: leakCreated + 5 * HOUR, browser: 'demo-browser-b' },
      { type: 'folio', at: leakCreated + DAY, browser: 'demo-browser-fuga', value: '123456' },
      { type: 'agency_resolved', at: now - 21 * DAY, browser: 'demo-browser-fuga' },
      { type: 'still_broken', at: now - 20 * DAY, browser: 'demo-browser-a' },
      { type: 'still_broken', at: now - 19 * DAY, browser: 'demo-browser-b' },
      { type: 'still_broken', at: now - 18 * DAY, browser: 'demo-browser-c' },
    ],
  });

  // A sinkhole in Laredo, TX that neighbors confirmed fixed five days ago: green.
  const sinkCreated = now - 12 * DAY;
  reports.push({
    id: 'demo-hundimiento',
    city: 'laredo-tx',
    service: 'drenaje',
    state: 'hundimiento',
    type: 'problem',
    zone: latLngToCell(27.56, -99.46, res),
    createdAt: sinkCreated,
    folio: null,
    agency: null,
    resolvedAt: now - 5 * DAY,
    reporter: 'demo-browser-hundimiento',
    events: [
      { type: 'created', at: sinkCreated, browser: 'demo-browser-hundimiento' },
      { type: 'resolved', at: now - 5 * DAY, browser: 'demo-browser-hundimiento' },
    ],
  });
  return reports;
}
