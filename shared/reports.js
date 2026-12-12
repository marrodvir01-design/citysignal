// Report validation shared by the app (demo mode) and the API.
// SPDX-License-Identifier: AGPL-3.0-only

export const EVENT_TYPES = ['metoo', 'folio', 'agency_resolved', 'resolved', 'still_broken'];

export function findState(services, serviceId, stateId) {
  const service = services.find((s) => s.id === serviceId);
  if (!service) return null;
  return service.states.find((st) => st.id === stateId) || null;
}

/**
 * Checks the per-browser limits. `mine` = reports this browser created in the last 24 hours.
 * Returns an error code, or null when the report is allowed.
 */
export function checkBrowserLimits(mine, { service, zone }, limits) {
  if (mine.length >= limits.reportsPerBrowserPerDay) return 'limit_daily';
  const sameSpot = mine.filter((r) => r.service === service && r.zone === zone).length;
  if (sameSpot >= limits.reportsPerServiceZonePerDay) return 'limit_zone';
  return null;
}

/** Folio numbers are short public ticket ids: letters, digits and dashes only. */
export function cleanFolio(value) {
  const folio = String(value || '').trim().slice(0, 40);
  return /^[A-Za-z0-9-]{3,40}$/.test(folio) ? folio : null;
}

/** Which events a browser may add to a report. */
export function eventAllowed(report, type) {
  if (!EVENT_TYPES.includes(type)) return false;
  if (report.type === 'positive') return false;
  if (report.resolvedAt && type !== 'still_broken') return false;
  return true;
}

/**
 * Cleans a zone comment. Returns the text to store, or an error code.
 * Links are refused to keep spam out.
 */
export function cleanComment(value, maxLength = 280) {
  const text = String(value || '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length < 2) return { error: 'comment_empty' };
  if (text.length > maxLength) return { error: 'comment_too_long' };
  if (/https?:|www\.|\.(com|net|org|mx|ly)\b/i.test(text)) return { error: 'comment_link' };
  return { text };
}
