// CitySignal API, a Cloudflare Worker backed by D1.
// The web app in /dist is served as static assets by the same Worker.
// SPDX-License-Identifier: AGPL-3.0-only

import { latLngToCell, cellToLatLng } from 'h3-js';
import puppeteer from '@cloudflare/puppeteer';
import bundle from '../../dist/config/bundle.json';
import { cityForPoint } from '../../shared/geo.js';
import { DEFAULT_RULES, daysOpen, shouldResolve } from '../../shared/semaforo.js';
import { buildDailyPost, localDate, localHour } from '../../shared/dailypost.js';
import es from '../../locales/es.json';
import { checkBrowserLimits, cleanComment, cleanFolio, eventAllowed, findState } from '../../shared/reports.js';

const { instance, cities, services } = bundle;
const RULES = { ...DEFAULT_RULES, ...instance.rules };
const LIMITS = instance.limits;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url);
    } catch (err) {
      if (err instanceof ApiError) return json({ error: err.code }, err.status);
      console.error(err);
      return json({ error: 'server_error' }, 500);
    }
  },

  // Cron (wrangler.toml [triggers]): every 10 minutes from 12:00 to 14:50 UTC, which covers 7:00 to 8:50 AM
  // in Nuevo Laredo in winter and in summer; dailyPost only acts in those local hours.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dailyPost(env, event.scheduledTime));
  },
};

async function route(request, env, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = request.method;

  if (parts[1] === 'health') return json({ ok: true });

  if (parts[1] === 'reports' && parts.length === 2) {
    if (method === 'GET') return json(await listReports(env, url.searchParams.get('scope')));
    if (method === 'POST') return json(await createReport(request, env), 201);
  }
  if (parts[1] === 'reports' && parts.length === 3 && method === 'GET') {
    return json(await getReport(env, parts[2]));
  }
  if (parts[1] === 'reports' && parts[3] === 'events' && method === 'POST') {
    return json(await addEvent(request, env, parts[2]), 201);
  }
  if (parts[1] === 'zones' && parts[3] === 'comments' && parts.length === 4) {
    if (method === 'GET') return json(await listComments(env, parts[2]));
    if (method === 'POST') return json(await addComment(request, env, parts[2]), 201);
  }
  if (parts[1] === 'export.csv' && method === 'GET') return exportCsv(env);
  if (parts[1] === 'daily-post' && parts.length === 2 && method === 'GET') return json({ text: await dailyPostText(env, Date.now()) });
  if (parts[1] === 'daily-post' && parts[2] === 'check' && method === 'GET') return json(await checkFacebook(env));
  // Temporary, one time (Dec 17): list the page's latest posts, then replace today's text-only post with one with the map picture.
  if (parts[1] === 'daily-post' && parts[2] === 'recent' && method === 'GET') return json(await recentPosts(env));
  if (parts[1] === 'daily-post' && parts[2] === 'repost' && method === 'GET') return json(await repostToday(env, new URL(request.url).searchParams.get('id')));

  throw new ApiError('not_found', 404);
}

// ---------- reads ----------

const REPORT_COLUMNS = `r.*,
  (SELECT COUNT(DISTINCT e.navegador) FROM eventos e WHERE e.reporte = r.id AND e.tipo = 'metoo') AS confirmaciones,
  (SELECT COUNT(DISTINCT e.navegador) FROM eventos e WHERE e.reporte = r.id AND e.tipo = 'still_broken') AS sigue_igual,
  (SELECT MAX(e.fecha) FROM eventos e WHERE e.reporte = r.id AND e.tipo = 'agency_resolved') AS dependencia_resuelto`;

async function listReports(env, scope) {
  if (scope === 'all') {
    const { results } = await env.DB.prepare(`SELECT ${REPORT_COLUMNS} FROM reportes r ORDER BY r.fecha DESC`).all();
    return { reports: results.map(toReport), now: Date.now() };
  }
  // The map needs recent reports plus every problem that is still open.
  const since = Date.now() - 90 * DAY;
  const { results } = await env.DB.prepare(
    `SELECT ${REPORT_COLUMNS} FROM reportes r
     WHERE COALESCE(r.actualizado, r.fecha) >= ?1 OR (r.tipo = 'problem' AND r.resuelto IS NULL)
     ORDER BY r.fecha DESC`,
  )
    .bind(since)
    .all();
  return { reports: results.map(toReport), now: Date.now() };
}

async function getReport(env, id) {
  const row = await env.DB.prepare(`SELECT ${REPORT_COLUMNS} FROM reportes r WHERE r.id = ?1`).bind(id).first();
  if (!row) throw new ApiError('not_found', 404);
  const [{ results }, { results: changes }] = await env.DB.batch([
    env.DB.prepare(`SELECT tipo, fecha, dato FROM eventos WHERE reporte = ?1 ORDER BY fecha ASC, id ASC`).bind(id),
    env.DB.prepare(`SELECT estado, fecha FROM cambios WHERE reporte = ?1 ORDER BY fecha ASC, id ASC`).bind(id),
  ]);
  const events = [
    ...results.map((e) => ({ type: e.tipo, at: e.fecha, value: e.dato || undefined })),
    ...changes.map((c) => ({ type: 'changed', at: c.fecha, value: c.estado })),
  ].sort((a, b) => a.at - b.at);
  return { ...toReport(row), events };
}

function toReport(row) {
  return {
    id: row.id,
    city: row.ciudad,
    service: row.servicio,
    state: row.estado,
    type: row.tipo,
    zone: row.zona,
    createdAt: row.fecha,
    updatedAt: row.actualizado || null,
    folio: row.folio,
    agency: row.dependencia,
    resolvedAt: row.resuelto,
    confirmations: row.confirmaciones || 0,
    stillBroken: row.sigue_igual || 0,
    agencyResolvedAt: row.dependencia_resuelto || null,
  };
}

// ---------- daily Facebook post ----------

const POST_TIMEZONE = cities[0].timezone;

async function dailyPostText(env, now) {
  const { reports } = await listReports(env);
  return buildDailyPost(reports, now, {
    title: instance.name,
    cities,
    services,
    names: { cities: es.cities, services: es.services },
    timezone: POST_TIMEZONE,
    // Full address with https so Facebook turns it into a link.
    url: `${instance.publicUrl}/#/`,
    rules: RULES,
  });
}

/**
 * Takes a picture of the map as it is now: opens the site's capture view (?captura=es) in a headless
 * browser (Cloudflare Browser Rendering, the BROWSER binding) and returns a JPEG.
 */
async function mapImage(env) {
  if (!env.BROWSER) throw new Error('no BROWSER binding');
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    // Page errors and failed requests, to explain a failure in the logs.
    const pageLog = [];
    page.on('pageerror', (e) => pageLog.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && pageLog.push(`console: ${m.text()}`));
    page.on('requestfailed', (r) => pageLog.push(`requestfailed: ${r.url()} ${r.failure()?.errorText || ''}`));
    try {
      await page.setViewport({ width: 1080, height: 1080 });
      // The page itself says when the map is drawn (data-listo), so don't also wait for every map tile to finish.
      await page.goto(`${instance.publicUrl}/?captura=es`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('body[data-listo="1"]', { timeout: 45000 });
      return await page.screenshot({ type: 'jpeg', quality: 85 });
    } catch (err) {
      err.pageLog = pageLog.slice(0, 20);
      throw err;
    }
  } finally {
    await browser.close();
  }
}

/** The picture of the map, trying a few times: Cloudflare's headless browser sometimes fails to start or load. */
async function mapImageWithRetries(env, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await mapImage(env);
    } catch (err) {
      console.error('map_image_failed', `try ${i}/${tries}`, String(err), JSON.stringify(err.pageLog || []));
      if (i >= tries) throw err;
      await new Promise((done) => setTimeout(done, 20000));
    }
  }
}

/** Posts to the Facebook page: a photo with the text as its caption, or the text alone when there is no picture. */
async function postToFacebook(env, text, image) {
  const pageId = encodeURIComponent(env.FB_PAGE_ID);
  let res;
  if (image) {
    const form = new FormData();
    form.append('caption', text);
    form.append('access_token', env.FB_PAGE_TOKEN);
    form.append('source', new Blob([image], { type: 'image/jpeg' }), 'mapa.jpg');
    res = await fetch(`https://graph.facebook.com/${pageId}/photos`, { method: 'POST', body: form });
  } else {
    const body = new URLSearchParams({ message: text, link: instance.publicUrl, access_token: env.FB_PAGE_TOKEN });
    res = await fetch(`https://graph.facebook.com/${pageId}/feed`, { method: 'POST', body });
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(`${res.status} ${detail.error?.message || ''}`);
  }
}

/**
 * Posts the summary of the map to the Facebook page, once a day, as a picture of the map with the link inside
 * the text. It never posts without the picture: crons fire every 10 minutes from instance.dailyPostHour local
 * time until the end of the next hour (7:00 to 8:50 by default), and a run that can't make the picture posts
 * nothing so the next run tries again. If the picture fails in every run, that day has no post.
 * Does nothing unless the FB_PAGE_ID variable and the FB_PAGE_TOKEN secret are set in Cloudflare.
 */
async function dailyPost(env, now) {
  if (!env.FB_PAGE_ID || !env.FB_PAGE_TOKEN) return;
  const firstHour = instance.dailyPostHour ?? 7;
  const hour = localHour(now, POST_TIMEZONE);
  if (hour !== firstHour && hour !== firstHour + 1) return;
  // The date row makes sure only one post goes out per day, even when runs overlap.
  const day = localDate(now, POST_TIMEZONE);
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS publicaciones (dia TEXT PRIMARY KEY, fecha INTEGER NOT NULL)`).run();
  const claimed = await env.DB.prepare(`INSERT OR IGNORE INTO publicaciones (dia, fecha) VALUES (?1, ?2)`).bind(day, now).run();
  if (!claimed.meta.changes) return;
  const release = () => env.DB.prepare(`DELETE FROM publicaciones WHERE dia = ?1`).bind(day).run();
  let image;
  try {
    image = await mapImageWithRetries(env);
  } catch {
    // No picture yet: free the day so the run 10 minutes from now tries again.
    await release();
    return;
  }
  try {
    await postToFacebook(env, await dailyPostText(env, Date.now()), image);
  } catch (err) {
    console.error('facebook_post_failed', String(err));
    await release();
  }
}

async function recentPosts(env) {
  const url = `https://graph.facebook.com/${encodeURIComponent(env.FB_PAGE_ID)}/posts?fields=id,created_time,message,full_picture&limit=5&access_token=${encodeURIComponent(env.FB_PAGE_TOKEN)}`;
  const data = await (await fetch(url)).json();
  if (data.error) return { error: data.error.message };
  return { posts: (data.data || []).map((p) => ({ id: p.id, created: p.created_time, picture: Boolean(p.full_picture), start: (p.message || '').slice(0, 60) })) };
}

async function repostToday(env, id) {
  const { posts, error } = await recentPosts(env);
  if (error) return { error };
  const old = posts.find((p) => p.id === id);
  if (!old || !old.created.startsWith('2026-12-17') || old.picture) return { error: 'not_todays_text_post' };
  const claimed = await env.DB.prepare(`INSERT OR IGNORE INTO publicaciones (dia, fecha) VALUES ('repost-2026-12-17', ?1)`).bind(Date.now()).run();
  if (!claimed.meta.changes) return { error: 'already_done' };
  let image;
  try {
    image = await mapImageWithRetries(env);
  } catch (err) {
    await env.DB.prepare(`DELETE FROM publicaciones WHERE dia = 'repost-2026-12-17'`).run();
    return { error: 'no_picture', detail: String(err) };
  }
  await postToFacebook(env, await dailyPostText(env, Date.now()), image);
  const del = await fetch(`https://graph.facebook.com/${encodeURIComponent(id)}?access_token=${encodeURIComponent(env.FB_PAGE_TOKEN)}`, { method: 'DELETE' });
  return { posted: true, deleted: (await del.json()).success === true, after: (await recentPosts(env)).posts };
}

/**
 * Read-only check of the Facebook setup: whether the page id and token are set and whether the token
 * can post to that page. Never returns the token itself.
 */
async function checkFacebook(env) {
  const result = { pageIdSet: Boolean(env.FB_PAGE_ID), tokenSet: Boolean(env.FB_PAGE_TOKEN) };
  if (!result.pageIdSet || !result.tokenSet) return result;
  const token = encodeURIComponent(env.FB_PAGE_TOKEN);
  try {
    const [debug, page] = await Promise.all([
      fetch(`https://graph.facebook.com/debug_token?input_token=${token}&access_token=${token}`).then((r) => r.json()),
      fetch(`https://graph.facebook.com/me?fields=id,name&access_token=${token}`).then((r) => r.json()),
    ]);
    const d = debug.data || {};
    result.valid = Boolean(d.is_valid);
    result.type = d.type || null;
    result.app = d.application || null;
    result.expires = d.expires_at === 0 ? 'never' : d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null;
    result.canPost = Array.isArray(d.scopes) && d.scopes.includes('pages_manage_posts');
    result.scopes = d.scopes || [];
    result.pageName = page.name || null;
    result.pageMatches = page.id === String(env.FB_PAGE_ID);
    result.error = debug.error?.message || d.error?.message || page.error?.message || null;
  } catch (err) {
    result.error = String(err);
  }
  return result;
}

// ---------- zone comments ----------

/** The city of a zone, or an error when the zone id is not a cell inside the covered area. */
function zoneCity(zone) {
  if (!/^[0-9a-f]{15}$/.test(zone)) throw new ApiError('bad_location');
  let lat, lng;
  try {
    [lat, lng] = cellToLatLng(zone);
  } catch {
    throw new ApiError('bad_location');
  }
  if (latLngToCell(lat, lng, instance.h3Resolution) !== zone) throw new ApiError('bad_location');
  const city = cityForPoint([lng, lat], cities);
  if (!city) throw new ApiError('outside_area');
  return city;
}

async function listComments(env, zone) {
  zoneCity(zone);
  const { results } = await env.DB.prepare(
    `SELECT id, texto, fecha FROM comentarios WHERE zona = ?1 ORDER BY fecha DESC LIMIT 50`,
  )
    .bind(zone)
    .all();
  return { comments: results.map((c) => ({ id: c.id, text: c.texto, at: c.fecha })) };
}

async function addComment(request, env, zone) {
  const body = await readJson(request);
  const city = zoneCity(zone);
  const cleaned = cleanComment(body.text, LIMITS.commentMaxLength);
  if (cleaned.error) throw new ApiError(cleaned.error);
  await limitIp(request, env);
  const browser = await hashBrowser(env, body.browserId);
  const now = Date.now();
  const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM comentarios WHERE navegador = ?1 AND fecha >= ?2`)
    .bind(browser, now - DAY)
    .first();
  if (n >= LIMITS.commentsPerBrowserPerDay) throw new ApiError('limit_comments', 429);
  await env.DB.prepare(`INSERT INTO comentarios (zona, ciudad, texto, fecha, navegador) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(zone, city, cleaned.text, now, browser)
    .run();
  return listComments(env, zone);
}

// ---------- writes ----------

async function createReport(request, env) {
  const body = await readJson(request);
  await verifyHuman(request, env, body.turnstileToken);
  await limitIp(request, env);

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new ApiError('bad_location');
  const state = findState(services, body.service, body.state);
  if (!state) throw new ApiError('bad_state');
  const city = cityForPoint([lng, lat], cities);
  if (!city) throw new ApiError('outside_area');

  const zone = latLngToCell(lat, lng, instance.h3Resolution);
  const browser = await hashBrowser(env, body.browserId);
  const ip = await hashIp(request, env);
  const now = Date.now();

  // Reporting again in the same zone and service updates the person's own report, with the time of the change,
  // so it never counts twice. The person is their browser, or their IP for reports that still count (72 hours),
  // which stops someone clearing the browser or opening another one to add more reports to the same zone.
  const own = await env.DB.prepare(
    `SELECT id FROM reportes WHERE servicio = ?2 AND zona = ?3
       AND ((navegador = ?1 AND COALESCE(actualizado, fecha) >= ?4)
         OR (ip = ?5 AND COALESCE(actualizado, fecha) >= ?6))
     ORDER BY COALESCE(actualizado, fecha) DESC LIMIT 1`,
  )
    .bind(browser, body.service, zone, now - instance.rules.reportMaxDays * DAY, ip, now - instance.rules.statusHours * HOUR)
    .first();
  if (own) {
    await env.DB.batch([
      env.DB.prepare(`UPDATE reportes SET estado = ?1, tipo = ?2, actualizado = ?3, resuelto = NULL WHERE id = ?4`).bind(
        state.id,
        state.type,
        now,
        own.id,
      ),
      env.DB.prepare(`INSERT INTO cambios (reporte, estado, tipo, fecha) VALUES (?1, ?2, ?3, ?4)`).bind(
        own.id,
        state.id,
        state.type,
        now,
      ),
    ]);
    return { ...(await getReport(env, own.id)), updated: true };
  }

  const { results: mine } = await env.DB.prepare(
    `SELECT servicio AS service, zona AS zone FROM reportes WHERE navegador = ?1 AND fecha >= ?2`,
  )
    .bind(browser, now - DAY)
    .all();
  const limitError = checkBrowserLimits(mine, { service: body.service, zone }, LIMITS);
  if (limitError) throw new ApiError(limitError, 429);

  const id = newId();
  const agency = cities.find((c) => c.id === city).agencies?.[body.service] || null;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO reportes (id, ciudad, servicio, estado, tipo, zona, fecha, dependencia, navegador, ip)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(id, city, body.service, state.id, state.type, zone, now, agency, browser, ip),
    env.DB.prepare(
      `INSERT INTO eventos (reporte, tipo, fecha, navegador, dato) VALUES (?1, 'created', ?2, ?3, ?4)`,
    ).bind(id, now, browser, state.id),
  ]);
  return getReport(env, id);
}

async function addEvent(request, env, id) {
  const body = await readJson(request);
  await limitIp(request, env);
  const row = await env.DB.prepare(`SELECT * FROM reportes WHERE id = ?1`).bind(id).first();
  if (!row) throw new ApiError('not_found', 404);
  const report = { type: row.tipo, resolvedAt: row.resuelto };
  const type = body.type;
  if (!eventAllowed(report, type)) throw new ApiError('event_not_allowed');
  if (type === 'metoo') {
    // "Me too" only confirms from inside the report's zone; elsewhere the app makes a new report instead.
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new ApiError('bad_location');
    if (latLngToCell(lat, lng, instance.h3Resolution) !== row.zona) throw new ApiError('not_in_zone');
  }

  const browser = await hashBrowser(env, body.browserId);
  const now = Date.now();
  const repeated = await env.DB.prepare(
    `SELECT 1 FROM eventos WHERE reporte = ?1 AND tipo = ?2 AND navegador = ?3 LIMIT 1`,
  )
    .bind(id, type, browser)
    .first();
  if (repeated) throw new ApiError('already_done', 409);
  if (type === 'metoo' && browser === row.navegador) throw new ApiError('own_report', 409);

  let value = null;
  const statements = [];
  if (type === 'folio') {
    if (row.folio) throw new ApiError('folio_exists', 409);
    value = cleanFolio(body.value);
    if (!value) throw new ApiError('bad_folio');
    statements.push(env.DB.prepare(`UPDATE reportes SET folio = ?1 WHERE id = ?2`).bind(value, id));
  }
  statements.unshift(
    env.DB.prepare(`INSERT INTO eventos (reporte, tipo, fecha, navegador, dato) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(
      id,
      type,
      now,
      browser,
      value,
    ),
  );
  await env.DB.batch(statements);

  if (type === 'resolved') {
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT navegador FROM eventos WHERE reporte = ?1 AND tipo = 'resolved'`,
    )
      .bind(id)
      .all();
    if (shouldResolve(results.map((r) => r.navegador), row.navegador, RULES)) {
      await env.DB.prepare(`UPDATE reportes SET resuelto = ?1 WHERE id = ?2 AND resuelto IS NULL`).bind(now, id).run();
    }
  }
  return getReport(env, id);
}

// ---------- export ----------

async function exportCsv(env) {
  const { reports, now } = await listReports(env, 'all');
  const header = [
    'id', 'city', 'service', 'state', 'type', 'zone', 'zone_lat', 'zone_lng', 'created_utc',
    'folio', 'agency', 'resolved_utc', 'confirmations', 'days_open',
  ];
  const lines = [header.join(',')];
  for (const r of reports) {
    const [lat, lng] = cellToLatLng(r.zone);
    lines.push(
      [
        r.id, r.city, r.service, r.state, r.type, r.zone, lat.toFixed(4), lng.toFixed(4),
        new Date(r.createdAt).toISOString(), r.folio || '', r.agency || '',
        r.resolvedAt ? new Date(r.resolvedAt).toISOString() : '', r.confirmations,
        r.type === 'positive' ? '' : daysOpen(r, now),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return new Response(lines.join('\n') + '\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${instance.id}-reports.csv"`,
    },
  });
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ---------- protection ----------

async function verifyHuman(request, env, token) {
  if (!env.TURNSTILE_SECRET) return; // bot check is off until a Turnstile secret is configured
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', String(token || ''));
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const outcome = await res.json();
  if (!outcome.success) throw new ApiError('bot_check_failed', 403);
}

async function hashIp(request, env) {
  return hash(env, `ip:${request.headers.get('CF-Connecting-IP') || 'local'}`);
}

async function limitIp(request, env) {
  const hashed = await hashIp(request, env);
  const now = Date.now();
  await env.DB.prepare(`DELETE FROM limites_ip WHERE fecha < ?1`).bind(now - DAY).run();
  const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM limites_ip WHERE ip = ?1 AND fecha >= ?2`)
    .bind(hashed, now - HOUR)
    .first();
  if (n >= LIMITS.requestsPerIpPerHour) throw new ApiError('limit_ip', 429);
  await env.DB.prepare(`INSERT INTO limites_ip (ip, fecha) VALUES (?1, ?2)`).bind(hashed, now).run();
}

async function hashBrowser(env, browserId) {
  const id = String(browserId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(id)) throw new ApiError('bad_browser');
  return hash(env, `browser:${id}`);
}

async function hash(env, value) {
  const salt = env.HASH_SALT || 'citysignal-dev-salt';
  const data = new TextEncoder().encode(`${salt}:${value}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- helpers ----------

class ApiError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new ApiError('bad_json');
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function newId() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}
