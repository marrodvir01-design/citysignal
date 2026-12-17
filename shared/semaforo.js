// CitySignal traffic-light rules.
// Shared by the web app (demo mode) and the API Worker, so both color the map the same way.
// SPDX-License-Identifier: AGPL-3.0-only

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const DEFAULT_RULES = {
  statusHours: 72,
  unconfirmedProblemDays: 14,
  confirmationsNeeded: 2,
  resolveVotesNeeded: 2,
  // Bad reports needed before a zone can turn orange or red (one or two reports alone stay yellow at most).
  orangeMinBad: 3,
  redMinBad: 5,
  reportMaxDays: 30,
  greenWindowDays: 30,
  // Milder failures count as half a bad report when mixing good and bad reports.
  halfStates: ['baja_presion', 'variaciones', 'turbia'],
  // Share of "bad" in a zone (0 to 1) where each color starts; below lime it is green.
  shareSteps: { lime: 0.25, yellow: 0.5, orange: 0.75, red: 0.9 },
};

/** How bad one report is: 0 for "it's fine", 0.5 for milder failures, 1 for the rest. */
export function severity(report, rules = DEFAULT_RULES) {
  if (report.type === 'positive') return 0;
  return rules.halfStates.includes(report.state) ? 0.5 : 1;
}

/**
 * A report as the app and the API exchange it:
 * { id, city, service, state, type: 'status'|'problem'|'positive', zone,
 *   createdAt: ms, updatedAt: ms|null (last time the reporter changed the state), folio: string|null, resolvedAt: ms|null, confirmations: number,
 *   events: [{ type, at: ms, value? }] }
 */

/** When the report's current state started: its last update, or when it was created. */
export function stateSince(report) {
  return report.updatedAt || report.createdAt;
}

export function isConfirmed(report, rules = DEFAULT_RULES) {
  return Boolean(report.folio) || (report.confirmations || 0) >= rules.confirmationsNeeded;
}

/** Every report stops counting on the map after reportMaxDays (one month). It stays in the history. */
export function isTooOld(report, now, rules = DEFAULT_RULES) {
  return now - stateSince(report) >= rules.reportMaxDays * DAY;
}

export function isActive(report, now, sameZoneService = [], rules = DEFAULT_RULES) {
  if (report.type === 'positive') return false;
  if (isTooOld(report, now, rules)) return false;
  if (report.resolvedAt) return false;
  // Outages count for 72 hours. A later "it's back" report doesn't erase them: it is mixed in (see zoneColor),
  // and the outage stops counting when its 72 hours are up, so outages that were probably fixed don't pile up.
  if (report.type === 'status') return now - stateSince(report) < rules.statusHours * HOUR;
  // problem
  if (isConfirmed(report, rules)) return true;
  return now - stateSince(report) < rules.unconfirmedProblemDays * DAY;
}

export function daysOpen(report, now) {
  const end = report.resolvedAt || now;
  return Math.max(0, Math.floor((end - stateSince(report)) / DAY));
}

/** Reports filtered to one service, or all when service is 'all'. */
export function filterByService(reports, service) {
  if (!service || service === 'all') return reports;
  return reports.filter((r) => r.service === service);
}

export function groupByZone(reports) {
  const zones = new Map();
  for (const r of reports) {
    if (!zones.has(r.zone)) zones.set(r.zone, []);
    zones.get(r.zone).push(r);
  }
  return zones;
}

/** Active reports of one zone, honoring "service is back" reports per service. */
export function activeReports(zoneReports, now, rules = DEFAULT_RULES) {
  return zoneReports.filter((r) =>
    isActive(
      r,
      now,
      zoneReports.filter((o) => o.service === r.service),
      rules,
    ),
  );
}

/**
 * Color of one zone: 'green' | 'lime' | 'yellow' | 'orange' | 'red', or 'none' when it has no report from the last month.
 * Mixes the zone's counted reports: outages and problems still active, plus "it's fine" reports from the last 72 hours.
 * share = average severity (0 = all fine, 1 = all full failures); the color comes from rules.shareSteps,
 * capped by how many bad reports there are (rules.orangeMinBad, rules.redMinBad).
 * zoneReports must already be filtered to the service being shown.
 */
export function zoneColor(allZoneReports, now, rules = DEFAULT_RULES) {
  const zoneReports = allZoneReports.filter((r) => !isTooOld(r, now, rules));
  if (zoneReports.length === 0) return 'none';
  const counted = zoneReports.filter((r) =>
    r.type === 'positive' ? now - stateSince(r) < rules.statusHours * HOUR : isActive(r, now, [], rules),
  );
  // Nothing counts any more: the failures expired or were fixed.
  if (counted.length === 0) return 'green';
  const share = counted.reduce((sum, r) => sum + severity(r, rules), 0) / counted.length;
  const bad = counted.filter((r) => r.type !== 'positive').length;
  const steps = rules.shareSteps;
  if (share >= steps.red && bad >= rules.redMinBad) return 'red';
  if (share > steps.orange && bad >= rules.orangeMinBad) return 'orange';
  if (share > steps.yellow) return 'yellow';
  if (share >= steps.lime) return 'lime';
  return 'green';
}

/** Map of zone id -> color for the reports given (already filtered by city and service). */
export function zoneColors(reports, now, rules = DEFAULT_RULES) {
  const result = new Map();
  for (const [zone, list] of groupByZone(reports)) {
    result.set(zone, zoneColor(list, now, rules));
  }
  return result;
}

/**
 * Color of a whole city from the colors of its zones, by majority, in the three traffic-light colors:
 * red when half or more of the zones with reports are red; yellow when half or more are yellow, orange or red;
 * green otherwise (most zones green or yellow-green).
 */
export function cityColor(colors) {
  const values = [...colors.values()].filter((c) => c !== 'none');
  if (values.length === 0) return 'green';
  const reds = values.filter((c) => c === 'red').length;
  const bad = values.filter((c) => c === 'red' || c === 'orange' || c === 'yellow').length;
  if (reds * 2 >= values.length) return 'red';
  if (bad * 2 >= values.length) return 'yellow';
  return 'green';
}

/** Summary used by the header banners and the share card. */
export function citySummary(reports, cityId, service, now, rules = DEFAULT_RULES) {
  const cityReports = filterByService(
    reports.filter((r) => r.city === cityId),
    service,
  );
  const colors = zoneColors(cityReports, now, rules);
  const counts = { red: 0, orange: 0, yellow: 0, lime: 0, green: 0, none: 0 };
  for (const c of colors.values()) counts[c] += 1;
  const active = [...groupByZone(cityReports).values()].reduce(
    (sum, list) => sum + activeReports(list, now, rules).length,
    0,
  );
  return { color: cityColor(colors), zones: counts, active };
}

/**
 * Whether a problem should now count as resolved, given resolve votes.
 * votes: array of browser ids (hashed) that said "it's fixed"; reporter: the reporter's id.
 */
export function shouldResolve(votes, reporter, rules = DEFAULT_RULES) {
  const distinct = new Set(votes);
  return distinct.has(reporter) || distinct.size >= rules.resolveVotesNeeded;
}
