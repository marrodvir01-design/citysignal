// Daily summary of the map, posted to the city's Facebook page every morning.
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_RULES, citySummary, filterByService, zoneColors } from './semaforo.js';

const DOTS = { green: '🟢', yellow: '🟡', red: '🔴', none: '⚪' };
const MEANINGS = { green: 'Bien', yellow: 'Algunas fallas', red: 'Muchas fallas', none: 'Sin reportes recientes' };

function plural(n, one, many) {
  return n === 1 ? one : many;
}

/** Text of one service line, or null when the service has no recent reports in the city. */
function serviceLine(cityReports, service, names, now, rules) {
  const colors = [...zoneColors(filterByService(cityReports, service.id), now, rules).values()].filter((c) => c !== 'none');
  if (colors.length === 0) return null;
  const many = colors.filter((c) => c === 'red' || c === 'orange').length;
  const some = colors.filter((c) => c === 'yellow' || c === 'lime').length;
  const label = `${service.icon} ${names.services[service.id] || service.id}`;
  if (many === 0 && some === 0) return `${label}: bien`;
  const parts = [];
  if (many) parts.push(`${many} ${plural(many, 'zona', 'zonas')} con muchas fallas`);
  if (some) parts.push(`${some} ${plural(some, 'zona', 'zonas')} con algunas fallas`);
  return `${label}: ${parts.join(' y ')}`;
}

/**
 * The post text for the given reports.
 * options: { cities, services, names: { cities, services }, timezone, url, rules }
 */
export function buildDailyPost(reports, now, options) {
  const { cities, services, names, timezone, url, title } = options;
  const rules = options.rules || DEFAULT_RULES;
  const when = new Intl.DateTimeFormat('es-MX', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const lines = [`🚦 ${title}, ${when.charAt(0).toUpperCase()}${when.slice(1)}`];
  for (const city of cities) {
    const cityReports = reports.filter((r) => r.city === city.id);
    const summary = citySummary(reports, city.id, 'all', now, rules);
    const serviceLines = services.map((s) => serviceLine(cityReports, s, names, now, rules)).filter(Boolean);
    const color = serviceLines.length === 0 ? 'none' : summary.color;
    lines.push('', `${DOTS[color]} ${names.cities[city.id] || city.name}: ${MEANINGS[color]}`);
    lines.push(...serviceLines);
    if (summary.active > 0) lines.push(`${summary.active} ${plural(summary.active, 'reporte activo', 'reportes activos')}`);
  }
  lines.push('', `¿Cómo está tu colonia? Repórtalo en unos cuantos toques: ${url}`);
  return lines.join('\n');
}

/** Hour of the day (0-23) of a moment in a time zone. */
export function localHour(now, timezone) {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now);
  return Number(hour) % 24;
}

/** Calendar date (YYYY-MM-DD) of a moment in a time zone. */
export function localDate(now, timezone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
