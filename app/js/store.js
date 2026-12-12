// Data access. Uses the API when it is there; otherwise a demo store that keeps
// everything in this browser (localStorage), seeded with sample reports.
// SPDX-License-Identifier: AGPL-3.0-only

import { latLngToCell } from '../vendor/h3-js.es.js';
import { cityForPoint } from '../shared/geo.js';
import { DEFAULT_RULES, shouldResolve } from '../shared/semaforo.js';
import { checkBrowserLimits, cleanComment, cleanFolio, eventAllowed, findState } from '../shared/reports.js';
import { seedReports } from './demo-data.js';

const DAY = 24 * 60 * 60 * 1000;

export function browserId() {
  let id = localStorage.getItem('citysignal-browser');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('citysignal-browser', id);
  }
  return id;
}

/** Report ids this browser created, so people can come back and update them. */
export const mine = {
  list: () => JSON.parse(localStorage.getItem('citysignal-mine') || '[]'),
  add(id) {
    const ids = [id, ...mine.list().filter((x) => x !== id)].slice(0, 100);
    localStorage.setItem('citysignal-mine', JSON.stringify(ids));
  },
  has: (id) => mine.list().includes(id),
};

/** Events this browser already sent, to hide buttons it can't press twice. */
export const done = {
  key: (id, type) => `${id}:${type}`,
  all: () => JSON.parse(localStorage.getItem('citysignal-done') || '{}'),
  has: (id, type) => Boolean(done.all()[done.key(id, type)]),
  add(id, type) {
    const all = done.all();
    all[done.key(id, type)] = true;
    localStorage.setItem('citysignal-done', JSON.stringify(all));
  },
};

export class StoreError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export async function createStore(bundle) {
  try {
    const res = await fetch('api/health', { cache: 'no-store' });
    if (res.ok && (await res.json()).ok) return new ApiStore();
  } catch {
    /* no API: fall through to demo mode */
  }
  return new LocalStore(bundle);
}

class ApiStore {
  mode = 'live';

  async list(scope) {
    const data = await this.#request(`api/reports${scope === 'all' ? '?scope=all' : ''}`);
    return data.reports;
  }

  get(id) {
    return this.#request(`api/reports/${encodeURIComponent(id)}`);
  }

  create({ lat, lng, service, state, turnstileToken }) {
    return this.#request('api/reports', {
      method: 'POST',
      body: { lat, lng, service, state, turnstileToken, browserId: browserId() },
    });
  }

  /** `where` ({ lat, lng }) is required for "me too": it only counts from inside the report's zone. */
  addEvent(id, type, value, where) {
    return this.#request(`api/reports/${encodeURIComponent(id)}/events`, {
      method: 'POST',
      body: { type, value, browserId: browserId(), lat: where?.lat, lng: where?.lng },
    });
  }

  async comments(zone) {
    return (await this.#request(`api/zones/${encodeURIComponent(zone)}/comments`)).comments;
  }

  async addComment(zone, text) {
    const data = await this.#request(`api/zones/${encodeURIComponent(zone)}/comments`, {
      method: 'POST',
      body: { text, browserId: browserId() },
    });
    return data.comments;
  }

  exportUrl() {
    return 'api/export.csv';
  }

  async #request(url, { method = 'GET', body } = {}) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new StoreError(data.error || 'server_error');
    return data;
  }
}

class LocalStore {
  mode = 'demo';
  #key = 'citysignal-demo-v1';

  constructor(bundle) {
    this.bundle = bundle;
    this.rules = { ...DEFAULT_RULES, ...bundle.instance.rules };
    if (!localStorage.getItem(this.#key)) {
      this.#save(seedReports(bundle, Date.now()));
    }
  }

  async list() {
    return this.#load().map((r) => this.#public(r));
  }

  async get(id) {
    const report = this.#load().find((r) => r.id === id);
    if (!report) throw new StoreError('not_found');
    return { ...this.#public(report), events: report.events.map(({ type, at, value }) => ({ type, at, value })) };
  }

  async create({ lat, lng, service, state }) {
    const { instance, cities, services } = this.bundle;
    const found = findState(services, service, state);
    if (!found) throw new StoreError('bad_state');
    const city = cityForPoint([lng, lat], cities);
    if (!city) throw new StoreError('outside_area');
    const zone = latLngToCell(lat, lng, instance.h3Resolution);
    const me = browserId();
    const now = Date.now();
    const reports = this.#load();
    const own = reports
      .filter((r) => r.reporter === me && r.service === service && r.zone === zone)
      .filter((r) => now - (r.updatedAt || r.createdAt) < this.rules.reportMaxDays * DAY)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (own) {
      Object.assign(own, { state, type: found.type, updatedAt: now, resolvedAt: null });
      own.events.push({ type: 'changed', at: now, value: state });
      this.#save(reports);
      return { ...(await this.get(own.id)), updated: true };
    }
    const recentMine = reports.filter((r) => r.reporter === me && now - r.createdAt < DAY);
    const limit = checkBrowserLimits(recentMine, { service, zone }, instance.limits);
    if (limit) throw new StoreError(limit);

    const report = {
      id: Math.random().toString(36).slice(2, 12),
      city,
      service,
      state,
      type: found.type,
      zone,
      createdAt: now,
      folio: null,
      agency: cities.find((c) => c.id === city).agencies?.[service] || null,
      resolvedAt: null,
      reporter: me,
      events: [{ type: 'created', at: now, browser: me, value: state }],
    };
    reports.push(report);
    this.#save(reports);
    return this.get(report.id);
  }

  async addEvent(id, type, value, where) {
    const reports = this.#load();
    const report = reports.find((r) => r.id === id);
    if (!report) throw new StoreError('not_found');
    if (!eventAllowed(report, type)) throw new StoreError('event_not_allowed');
    if (type === 'metoo') {
      const lat = Number(where?.lat);
      const lng = Number(where?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new StoreError('bad_location');
      if (latLngToCell(lat, lng, this.bundle.instance.h3Resolution) !== report.zone) throw new StoreError('not_in_zone');
    }
    const me = browserId();
    if (report.events.some((e) => e.type === type && e.browser === me)) throw new StoreError('already_done');
    if (type === 'metoo' && report.reporter === me) throw new StoreError('own_report');
    const now = Date.now();
    let stored;
    if (type === 'folio') {
      if (report.folio) throw new StoreError('folio_exists');
      stored = cleanFolio(value);
      if (!stored) throw new StoreError('bad_folio');
      report.folio = stored;
    }
    report.events.push({ type, at: now, browser: me, value: stored || undefined });
    if (type === 'resolved' && !report.resolvedAt) {
      const votes = report.events.filter((e) => e.type === 'resolved').map((e) => e.browser);
      if (shouldResolve(votes, report.reporter, this.rules)) report.resolvedAt = now;
    }
    this.#save(reports);
    return this.get(id);
  }

  async comments(zone) {
    const all = JSON.parse(localStorage.getItem('citysignal-demo-comments') || '[]');
    return all.filter((c) => c.zone === zone).sort((a, b) => b.at - a.at).slice(0, 50);
  }

  async addComment(zone, text) {
    const { limits } = this.bundle.instance;
    const cleaned = cleanComment(text, limits.commentMaxLength);
    if (cleaned.error) throw new StoreError(cleaned.error);
    const all = JSON.parse(localStorage.getItem('citysignal-demo-comments') || '[]');
    const now = Date.now();
    if (all.filter((c) => now - c.at < DAY).length >= limits.commentsPerBrowserPerDay) {
      throw new StoreError('limit_comments');
    }
    all.push({ id: now, zone, text: cleaned.text, at: now });
    localStorage.setItem('citysignal-demo-comments', JSON.stringify(all));
    return this.comments(zone);
  }

  /** Builds the CSV in the browser, with the same columns as the API export. */
  exportUrl(reports, zoneCenter) {
    const now = Date.now();
    const header = 'id,city,service,state,type,zone,zone_lat,zone_lng,created_utc,folio,agency,resolved_utc,confirmations,days_open';
    const rows = reports.map((r) => {
      const [lat, lng] = zoneCenter(r.zone);
      const days = r.type === 'positive' ? '' : Math.floor(((r.resolvedAt || now) - r.createdAt) / DAY);
      return [
        r.id, r.city, r.service, r.state, r.type, r.zone, lat.toFixed(4), lng.toFixed(4),
        new Date(r.createdAt).toISOString(), r.folio || '', r.agency || '',
        r.resolvedAt ? new Date(r.resolvedAt).toISOString() : '', r.confirmations, days,
      ].join(',');
    });
    const blob = new Blob([[header, ...rows].join('\n') + '\n'], { type: 'text/csv' });
    return URL.createObjectURL(blob);
  }

  /** Clears the demo data and puts the sample reports back. */
  reset() {
    localStorage.removeItem(this.#key);
    this.#save(seedReports(this.bundle, Date.now()));
  }

  #public(r) {
    const metoo = new Set(r.events.filter((e) => e.type === 'metoo').map((e) => e.browser));
    const still = new Set(r.events.filter((e) => e.type === 'still_broken').map((e) => e.browser));
    const agency = r.events.filter((e) => e.type === 'agency_resolved').map((e) => e.at);
    return {
      id: r.id,
      city: r.city,
      service: r.service,
      state: r.state,
      type: r.type,
      zone: r.zone,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt || null,
      folio: r.folio,
      agency: r.agency,
      resolvedAt: r.resolvedAt,
      confirmations: metoo.size,
      stillBroken: still.size,
      agencyResolvedAt: agency.length ? Math.max(...agency) : null,
    };
  }

  #load() {
    return JSON.parse(localStorage.getItem(this.#key) || '[]');
  }

  #save(reports) {
    localStorage.setItem(this.#key, JSON.stringify(reports));
  }
}
