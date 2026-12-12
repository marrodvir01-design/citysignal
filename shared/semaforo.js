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
  redMinActive: 5,
  yellowMinActive: 2,
  reportMaxDays: 30,
  greenWindowDays: 30,
  cityRedShare: 0.1,
  // States that paint a zone yellow-green ('lime') from the first report, when nothing worse is active there.
  limeStates: ['baja_presion'],
};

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

/** True when a later "service is back" report in the same zone and service closes this one. */
export function isClosedByPositive(report, sameZoneService) {
  if (report.type !== 'status') return false;
  return sameZoneService.some(
    (other) => other.type === 'positive' && stateSince(other) > stateSince(report),
  );
}

/** Every report stops counting on the map after reportMaxDays (one month). It stays in the history. */
export function isTooOld(report, now, rules = DEFAULT_RULES) {
  return now - stateSince(report) >= rules.reportMaxDays * DAY;
}

export function isActive(report, now, sameZoneService = [], rules = DEFAULT_RULES) {
  if (report.type === 'positive') return false;
  if (isTooOld(report, now, rules)) return false;
  if (report.resolvedAt) return false;
  if (report.type === 'status') {
    if (now - stateSince(report) >= rules.statusHours * HOUR) return false;
    return !isClosedByPositive(report, sameZoneService);
  }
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
 * Color of one zone: 'red' | 'yellow' | 'lime' | 'green' | 'none'.
 * zoneReports must already be filtered to the service being shown.
 */
export function zoneColor(allZoneReports, now, rules = DEFAULT_RULES) {
  const zoneReports = allZoneReports.filter((r) => !isTooOld(r, now, rules));
  const active = activeReports(zoneReports, now, rules);
  if (active.length >= rules.redMinActive) return 'red';
  if (active.length > 0 && active.every((r) => rules.limeStates.includes(r.state))) return 'lime';
  if (active.length >= rules.yellowMinActive) return 'yellow';

  // Green: most recent reports say the service is back...
  const recent = zoneReports.filter((r) => now - stateSince(r) < rules.statusHours * HOUR);
  const positives = recent.filter((r) => r.type === 'positive').length;
  if (positives > 0 && positives > recent.length / 2) return 'green';

  // ...or nothing is active and something was fixed in the last 30 days.
  if (active.length === 0) {
    const window = rules.greenWindowDays * DAY;
    const fixedRecently = zoneReports.some(
      (r) =>
        (r.resolvedAt && now - r.resolvedAt < window) ||
        (r.type === 'positive' && now - stateSince(r) < window),
    );
    if (fixedRecently) return 'green';
  }
  return 'none';
}

/** Map of zone id -> color for the reports given (already filtered by city and service). */
export function zoneColors(reports, now, rules = DEFAULT_RULES) {
  const result = new Map();
  for (const [zone, list] of groupByZone(reports)) {
    result.set(zone, zoneColor(list, now, rules));
  }
  return result;
}

/** Color of a whole city from the colors of its zones. */
export function cityColor(colors, rules = DEFAULT_RULES) {
  const values = [...colors.values()].filter((c) => c !== 'none');
  if (values.length === 0) return 'green';
  const reds = values.filter((c) => c === 'red').length;
  const yellows = values.filter((c) => c === 'yellow').length;
  if (reds / values.length >= rules.cityRedShare) return 'red';
  if (reds + yellows > 0) return 'yellow';
  return 'green';
}

/** Summary used by the header banners and the share card. */
export function citySummary(reports, cityId, service, now, rules = DEFAULT_RULES) {
  const cityReports = filterByService(
    reports.filter((r) => r.city === cityId),
    service,
  );
  const colors = zoneColors(cityReports, now, rules);
  const counts = { red: 0, yellow: 0, lime: 0, green: 0, none: 0 };
  for (const c of colors.values()) counts[c] += 1;
  const active = [...groupByZone(cityReports).values()].reduce(
    (sum, list) => sum + activeReports(list, now, rules).length,
    0,
  );
  return { color: cityColor(colors, rules), zones: counts, active };
}

/**
 * Whether a problem should now count as resolved, given resolve votes.
 * votes: array of browser ids (hashed) that said "it's fixed"; reporter: the reporter's id.
 */
export function shouldResolve(votes, reporter, rules = DEFAULT_RULES) {
  const distinct = new Set(votes);
  return distinct.has(reporter) || distinct.size >= rules.resolveVotesNeeded;
}
