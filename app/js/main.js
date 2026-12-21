// CitySignal web app: traffic-light map, three-tap reports and public history.
// SPDX-License-Identifier: AGPL-3.0-only

import { loadLocale, initialLocale, localeWasChosen, t, pick, formatDate, timeAgo, locale } from './i18n.js';
import { createStore, mine, done } from './store.js';
import {
  DEFAULT_RULES,
  activeReports,
  citySummary,
  daysOpen,
  filterByService,
  groupByZone,
  isActive,
  isTooOld,
  isConfirmed,
  stateSince,
  zoneColor,
  zoneColors,
} from '../shared/semaforo.js';
import { cityForPoint } from '../shared/geo.js';
import { cellToBoundary, cellToLatLng, cellToParent, latLngToCell } from '../vendor/h3-js.es.js';
import { drawShareCard, shareCanvas } from './sharecard.js';
import { createStaticMap, drawStaticMap, hasWebGL } from './capture-static.js';

const COLORS = { red: '#d93025', orange: '#ef7d0b', yellow: '#f2b705', lime: '#9bbf1f', green: '#1e8e3e', none: '#9aa0a6' };
// Zones grouped by zoom: up close each zone on its own; zoomed out, zones join into bigger hexagons
// (their H3 parents), adding up their reports and getting their color again from the same scale.
const ZOOM_GROUPS = [
  { step: 0, minzoom: 11 },
  { step: 1, minzoom: 9, maxzoom: 11 },
  { step: 2, maxzoom: 9 },
];

const BLANK_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0f2' } }],
};

// ?captura=es opens a clean view of the map in that language, for the picture in the daily Facebook post:
// no buttons, the map fitted to the zones with reports, and data-listo="1" on <body> once it is drawn.
const CAPTURE = new URLSearchParams(location.search).get('captura');

const app = {
  bundle: null,
  rules: DEFAULT_RULES,
  store: null,
  reports: [],
  now: Date.now(),
  service: 'all',
  map: null,
  mapReady: false,
  // Without WebGL (MapLibre can't draw): the simple map from capture-static.js.
  staticMap: null,
  flow: null,
};

boot().catch((err) => {
  console.error(err);
  document.body.textContent = 'CitySignal could not start. / CitySignal no pudo iniciar.';
});

async function boot() {
  app.bundle = await (await fetch('config/bundle.json')).json();
  const { instance } = app.bundle;
  app.rules = { ...DEFAULT_RULES, ...instance.rules };
  const captureLocale = CAPTURE && instance.locales.includes(CAPTURE) ? CAPTURE : null;
  if (CAPTURE) document.body.classList.add('captura');
  await loadLocale(captureLocale || initialLocale(instance.locales, instance.defaultLocale));
  app.store = await createStore(app.bundle);
  document.title = instance.name;
  renderChrome();
  const webgl = hasWebGL();
  if (CAPTURE && !webgl) {
    await refresh();
    await drawStaticCapture();
    document.body.dataset.listo = '1';
    return;
  }
  if (webgl) initMap();
  else initStaticMap();
  await refresh();
  app.loaded = true;
  if (CAPTURE) {
    if (app.mapReady) fitCapture();
    return;
  }
  window.addEventListener('hashchange', route);
  route();
  localeFromAllowedLocation();
}

function rerenderAll() {
  renderChrome();
  renderBanners();
  route();
  if (app.flow) renderFlow();
}

/**
 * Language by location: Spanish in Nuevo Laredo, English in Laredo, TX (each city's defaultLocale),
 * unless the person picked a language with the button.
 */
async function localeForPlace(point) {
  if (localeWasChosen()) return;
  const cityId = cityForPoint(point, app.bundle.cities);
  const wanted = cityById(cityId)?.defaultLocale;
  if (!wanted || wanted === locale() || !app.bundle.instance.locales.includes(wanted)) return;
  await loadLocale(wanted);
  rerenderAll();
}

/** On opening, only if location is already allowed: never asks for permission just for the language. */
async function localeFromAllowedLocation() {
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' });
    if (status?.state !== 'granted') return;
    navigator.geolocation.getCurrentPosition(
      (pos) => localeForPlace([pos.coords.longitude, pos.coords.latitude]),
      () => {},
      { timeout: 10000, maximumAge: 10 * 60000 },
    );
  } catch {
    /* permissions API not available */
  }
}

// ---------- data ----------

async function refresh() {
  app.reports = await app.store.list();
  app.now = Date.now();
  renderBanners();
  updateMap();
}

function cityById(id) {
  return app.bundle.cities.find((c) => c.id === id);
}

/** One line of a report's history. Created and changed events carry the state at that time. */
function eventText(e) {
  if (e.type === 'created' && e.value) return t('events.createdAs', { value: t(`states.${e.value}`) });
  if (e.type === 'changed') return t('events.changed', { value: t(`states.${e.value}`) });
  return t(`events.${e.type}`, { value: e.value || '' });
}

function stateLabel(report) {
  return t(`states.${report.state}`);
}

/** A short, readable zone code: H3 ids end in padding "f"s, so use the digits before them. */
function shortZone(zone) {
  return zone.replace(/f+$/, '').slice(-4).toUpperCase();
}

/** "City · Colonia" when the zone has a known name, else "City · Zone 1234". */
function zoneTitle(cityId, zone) {
  const name = cityById(cityId)?.zoneNames?.[zone];
  return `${t(`cities.${cityId}`)} · ${name || t('zone.label', { id: shortZone(zone) })}`;
}

function serviceIcon(serviceId) {
  return app.bundle.services.find((s) => s.id === serviceId)?.icon || '•';
}

// ---------- chrome: header, banners, filters, menu ----------

function renderChrome() {
  const { instance } = app.bundle;
  document.getElementById('appName').textContent = instance.name;
  document.getElementById('tagline').textContent = t('app.tagline');

  const langBtn = document.getElementById('langBtn');
  const other = instance.locales.find((l) => l !== locale()) || locale();
  langBtn.textContent = other.toUpperCase();
  langBtn.setAttribute('aria-label', t('app.changeLanguage'));
  langBtn.onclick = async () => {
    await loadLocale(other, { chosen: true });
    rerenderAll();
  };

  document.getElementById('menuBtn').setAttribute('aria-label', t('menu.open'));
  document.getElementById('menuBtn').onclick = openMenu;

  const demo = document.getElementById('demoBanner');
  demo.hidden = app.store.mode !== 'demo';
  demo.textContent = t('app.demoMode');

  const reportBtn = document.getElementById('reportBtn');
  reportBtn.textContent = t('report.button');
  reportBtn.onclick = startReport;

  renderFilters();
  renderLegend();
}

function renderFilters() {
  const nav = document.getElementById('filters');
  nav.replaceChildren(
    ...[{ id: 'all', icon: '' }, ...app.bundle.services].map((s) =>
      el(
        'button',
        {
          class: `chip${app.service === s.id ? ' chip-on' : ''}`,
          'aria-pressed': String(app.service === s.id),
          onclick: () => {
            app.service = s.id;
            renderFilters();
            renderBanners();
            updateMap();
          },
        },
        s.id === 'all' ? t('filters.all') : `${s.icon} ${t(`services.${s.id}`)}`,
      ),
    ),
  );
}

function renderLegend() {
  document.getElementById('legend').replaceChildren(
    // Only the three traffic-light colors, each with what it means.
    ...['green', 'yellow', 'red'].map((c) =>
      el('span', { class: 'legend-item' }, el('i', { class: `dot dot-${c}` }), t(`legend.${c}`)),
    ),
  );
}

function renderBanners() {
  const box = document.getElementById('cityBanners');
  box.replaceChildren(
    ...app.bundle.cities.map((city) => {
      const s = citySummary(app.reports, city.id, app.service, app.now, app.rules);
      return el(
        'div',
        { class: `banner banner-${s.color}` },
        el('strong', {}, t('banner.today', { city: t(`cities.${city.id}`) })),
        el('span', { class: 'banner-color' }, t(`colors.${s.color}`).toUpperCase()),
      );
    }),
  );
}

function openMenu() {
  const links = [
    ['#/mine', t('menu.mine')],
    ['#/stats', t('menu.stats')],
    ['#/official', t('menu.official')],
    ['#/privacy', t('menu.privacy')],
  ];
  const items = [
    ...links.map(([href, label]) => el('a', { class: 'menu-item', href, onclick: closeSheet }, label)),
    el('button', { class: 'menu-item', onclick: shareCityCard }, t('menu.shareCard')),
  ];
  if (app.store.mode === 'demo') {
    items.push(
      el(
        'button',
        {
          class: 'menu-item',
          onclick: async () => {
            app.store.reset();
            closeSheet();
            await refresh();
          },
        },
        t('menu.resetDemo'),
      ),
    );
  }
  openSheet(el('div', {}, el('h2', {}, t('menu.title')), ...items));
}

// ---------- map ----------

function initMap() {
  const { instance } = app.bundle;
  const map = new maplibregl.Map({
    container: 'map',
    style: instance.map.style,
    center: instance.map.center,
    zoom: instance.map.zoom,
    attributionControl: {
      compact: true,
      // Credit for the colonia names, as their source's terms ask.
      customAttribution: [...new Set(app.bundle.cities.map((c) => c.zoneNamesSource).filter(Boolean))].map((s) => `${t('zone.namesCredit')}: ${s}`),
    },
  });
  app.map = map;
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  // If the base map can't load (offline, blocked), keep working on a plain background.
  const fallback = setTimeout(() => {
    if (!app.mapReady) map.setStyle(BLANK_STYLE);
  }, 8000);
  map.on('error', (e) => {
    if (!app.mapReady && /style/i.test(String(e?.error?.message || ''))) map.setStyle(BLANK_STYLE);
  });
  map.on('style.load', () => {
    clearTimeout(fallback);
    addLayers();
    app.mapReady = true;
    updateMap();
    if (CAPTURE && app.loaded) fitCapture();
  });
  map.on('click', onMapClick);
}

function addLayers() {
  const map = app.map;
  map.addSource('cities', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: app.bundle.cities.map((c) => ({ type: 'Feature', properties: { id: c.id }, geometry: c.boundary })),
    },
  });
  // The city limits are hand-drawn and only decide which city a report belongs to, so they are not drawn.
  map.addSource('zones', { type: 'geojson', data: emptyCollection() });
  map.addSource('zone-counts', { type: 'geojson', data: emptyCollection() });
  const canWrite = Boolean(map.getStyle().glyphs);
  for (const { step, minzoom, maxzoom } of ZOOM_GROUPS) {
    const range = { ...(minzoom != null && { minzoom }), ...(maxzoom != null && { maxzoom }) };
    const filter = ['==', ['get', 'step'], step];
    map.addLayer({
      id: `zones-fill-${step}`,
      type: 'fill',
      source: 'zones',
      filter,
      ...range,
      paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.55 },
    });
    map.addLayer({
      id: `zones-line-${step}`,
      type: 'line',
      source: 'zones',
      filter,
      ...range,
      paint: { 'line-color': ['get', 'fill'], 'line-width': 1.5 },
    });
    // Number of reports in the hexagon (needs the base map's fonts, so not on the plain fallback background).
    if (canWrite) {
      map.addLayer({
        id: `zones-count-${step}`,
        type: 'symbol',
        source: 'zone-counts',
        filter,
        ...range,
        layout: { 'text-field': ['get', 'count'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true },
        paint: { 'text-color': '#202124', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
      });
    }
  }
  map.addSource('pick', { type: 'geojson', data: emptyCollection() });
  map.addLayer({
    id: 'pick',
    type: 'circle',
    source: 'pick',
    paint: { 'circle-radius': 9, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 },
  });
}

/** Capture view: fits the map to the zones with reports (at least the default view), then marks the page ready. */
function fitCapture() {
  const map = app.map;
  const points = app.reports.filter((r) => !isTooOld(r, app.now, app.rules)).map((r) => {
    const [lat, lng] = cellToLatLng(r.zone);
    return [lng, lat];
  });
  if (points.length) {
    const bounds = new maplibregl.LngLatBounds(app.bundle.instance.map.center, app.bundle.instance.map.center);
    for (const p of points) bounds.extend(p);
    map.fitBounds(bounds, { padding: 70, maxZoom: app.bundle.instance.map.zoom, duration: 0 });
  }
  map.once('idle', () => {
    document.body.dataset.listo = '1';
  });
  map.triggerRepaint();
}

function emptyCollection() {
  return { type: 'FeatureCollection', features: [] };
}

/** The hexagons and their counts for every zoom group, as the map's sources take them. */
function mapFeatures() {
  const base = app.bundle.instance.h3Resolution;
  const reports = filterByService(app.reports, app.service).filter((r) => !isTooOld(r, app.now, app.rules));
  const features = [];
  const counts = [];
  for (const { step } of ZOOM_GROUPS) {
    const groups = new Map();
    for (const r of reports) {
      const cell = step === 0 ? r.zone : cellToParent(r.zone, base - step);
      if (!groups.has(cell)) groups.set(cell, []);
      groups.get(cell).push(r);
    }
    for (const [cell, list] of groups) {
      const color = zoneColor(list, app.now, app.rules);
      if (color === 'none') continue;
      const props = { zone: cell, step, city: list[0].city, color, fill: COLORS[color], count: String(list.length) };
      features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [cellToBoundary(cell, true)] } });
      const [lat, lng] = cellToLatLng(cell);
      counts.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lng, lat] } });
    }
  }
  return { features, counts };
}

function updateMap() {
  if (app.staticMap) {
    app.staticMap.redraw();
    return;
  }
  if (!app.mapReady) return;
  const { features, counts } = mapFeatures();
  app.map.getSource('zones').setData({ type: 'FeatureCollection', features });
  app.map.getSource('zone-counts').setData({ type: 'FeatureCollection', features: counts });
}

/** Capture view in a browser without WebGL: the same picture, drawn with plain tiles and SVG. */
function drawStaticCapture() {
  const { instance } = app.bundle;
  const points = app.reports.filter((r) => !isTooOld(r, app.now, app.rules)).map((r) => {
    const [lat, lng] = cellToLatLng(r.zone);
    return [lng, lat];
  });
  return drawStaticMap({
    container: document.getElementById('map'),
    points,
    center: instance.map.center,
    maxZoom: instance.map.zoom,
    featuresFor: staticFeatures,
    credits: zoneNameCredits(),
  });
}

/** The live map's hexagons and counts for the zoom group shown at `zoom`, for the map without WebGL. */
function staticFeatures(zoom) {
  const { features, counts } = mapFeatures();
  const step = ZOOM_GROUPS.find((g) => zoom >= (g.minzoom ?? -Infinity) && zoom < (g.maxzoom ?? Infinity)).step;
  return { features: features.filter((f) => f.properties.step === step), counts: counts.filter((f) => f.properties.step === step) };
}

function zoneNameCredits() {
  return [...new Set(app.bundle.cities.map((c) => c.zoneNamesSource).filter(Boolean))].map((s) => `${t('zone.namesCredit')}: ${s}`);
}

/** The site in a browser without WebGL: the same map, drawn with plain tiles and SVG, that you can move and tap. */
function initStaticMap() {
  const { instance } = app.bundle;
  app.staticMap = createStaticMap({
    container: document.getElementById('map'),
    center: instance.map.center,
    zoom: instance.map.zoom,
    featuresFor: staticFeatures,
    credits: zoneNameCredits(),
    onClick: (lngLat, feature) => mapClicked(lngLat, feature?.properties, (center, zoom) => app.staticMap.setView(center, zoom)),
  });
}

function showPick(lngLat) {
  if (app.staticMap) {
    app.staticMap.setPick(lngLat);
    return;
  }
  if (!app.mapReady) return;
  app.map.getSource('pick').setData(
    lngLat
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: lngLat } }] }
      : emptyCollection(),
  );
}

function onMapClick(e) {
  const layers = ZOOM_GROUPS.map((g) => `zones-fill-${g.step}`);
  const hit = app.flow ? null : app.map.queryRenderedFeatures(e.point, { layers })[0];
  mapClicked([e.lngLat.lng, e.lngLat.lat], hit?.properties, (center, zoom) => app.map.easeTo({ center, zoom }));
}

/** A tap on the map (live or without WebGL): picks the report's place, opens a zone or zooms into a group. */
function mapClicked(lngLat, hit, zoomTo) {
  if (app.flow?.step === 'location') {
    choosePoint(lngLat);
    return;
  }
  if (app.flow) return;
  if (!hit) return;
  if (hit.step === 0) {
    openZone(hit.zone, hit.city);
  } else {
    // A group of zones: zoom in to see the zones inside it.
    const [lat, lng] = cellToLatLng(hit.zone);
    const group = ZOOM_GROUPS.find((g) => g.step === hit.step - 1);
    zoomTo([lng, lat], group.minzoom + 0.5);
  }
}

// ---------- zone sheet ----------

function openZone(zone, cityId) {
  const zoneReports = filterByService(
    app.reports.filter((r) => r.zone === zone),
    app.service,
  );
  const active = activeReports(zoneReports, app.now, app.rules);
  const color = zoneColors(zoneReports, app.now, app.rules).get(zone) || 'none';
  const recentPositive = zoneReports.filter(
    (r) => r.type === 'positive' && app.now - stateSince(r) < app.rules.statusHours * 3600e3,
  );
  const rows = [...active, ...recentPositive]
    .sort((a, b) => stateSince(b) - stateSince(a))
    .map((r) => reportRow(r, { withMeToo: r.type !== 'positive' }));

  openSheet(
    el(
      'div',
      {},
      el('h2', {}, zoneTitle(cityId, zone)),
      el('p', { class: `pill pill-${color}` }, t(`colors.${color}`)),
      el('p', { class: 'muted' }, t('zone.activeCount', { n: active.length })),
      rows.length ? el('ul', { class: 'list' }, rows) : el('p', {}, t('zone.empty')),
      zoneHistory(zoneReports, [...active, ...recentPositive]),
      zoneComments(zone),
    ),
  );
}

/** Past reports of the zone that no longer count on the map, newest first. */
function zoneHistory(zoneReports, active) {
  const shown = new Set(active.map((r) => r.id));
  const past = zoneReports
    .filter((r) => !shown.has(r.id))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20);
  if (!past.length) return null;
  return el('section', { class: 'zone-section' },
    el('h3', {}, t('zone.history')),
    el('ul', { class: 'list' }, past.map((r) => reportRow(r))),
  );
}

/** Short text comments about the zone, shown at the end of its panel. */
function zoneComments(zone) {
  const { commentMaxLength = 280 } = app.bundle.instance.limits;
  const list = el('ul', { class: 'list comments' }, el('li', { class: 'muted small' }, t('zone.commentsLoading')));
  const error = el('p', { class: 'error', hidden: true });
  const input = el('textarea', { maxlength: String(commentMaxLength), rows: '2', placeholder: t('zone.commentPlaceholder') });
  const counter = el('span', { class: 'muted small' }, `0/${commentMaxLength}`);
  input.addEventListener('input', () => (counter.textContent = `${input.value.length}/${commentMaxLength}`));

  const show = (comments) => {
    list.replaceChildren(
      ...(comments.length
        ? comments.map((c) => el('li', { class: 'comment' }, el('p', {}, c.text), el('span', { class: 'muted small' }, timeAgo(c.at))))
        : [el('li', { class: 'muted small' }, t('zone.noComments'))]),
    );
  };
  app.store.comments(zone).then(show).catch(() => list.replaceChildren(el('li', { class: 'muted small' }, t('errors.server_error'))));

  const send = el('button', { class: 'btn', type: 'submit' }, t('zone.commentSend'));
  const form = el('form', {
    class: 'comment-form',
    onsubmit: async (ev) => {
      ev.preventDefault();
      send.disabled = true;
      error.hidden = true;
      try {
        show(await app.store.addComment(zone, input.value));
        input.value = '';
        counter.textContent = `0/${commentMaxLength}`;
      } catch (err) {
        error.textContent = t(`errors.${err.code || 'server_error'}`);
        error.hidden = false;
      }
      send.disabled = false;
    },
  },
    input,
    el('div', { class: 'inline' }, send, counter),
    el('p', { class: 'muted small' }, t('report.noPersonalData')),
    error,
  );
  return el('section', { class: 'zone-section' }, el('h3', {}, t('zone.comments')), list, form);
}

function reportRow(r, { withMeToo = false } = {}) {
  const canMeToo = withMeToo && !mine.has(r.id) && !done.has(r.id, 'metoo') && !r.resolvedAt;
  return el(
    'li',
    { class: 'row' },
    el(
      'a',
      { href: `#/r/${r.id}`, onclick: closeSheet, class: 'row-main' },
      el('span', { class: 'row-title' }, `${serviceIcon(r.service)} ${stateLabel(r)}`),
      el(
        'span',
        { class: 'muted small' },
        [timeAgo(stateSince(r), app.now), r.confirmations ? t('zone.confirmations', { n: r.confirmations }) : null]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
    canMeToo
      ? el(
          'button',
          {
            class: 'btn btn-small',
            onclick: async (ev) => {
              ev.currentTarget.disabled = true;
              await meToo(r);
              closeSheet();
            },
          },
          t('zone.meToo'),
        )
      : null,
  );
}

async function sendEvent(id, type, value) {
  try {
    const updated = await app.store.addEvent(id, type, value);
    done.add(id, type);
    toast(t(`events.thanks.${type}`));
    await refresh();
    return updated;
  } catch (err) {
    toast(t(`errors.${err.code || 'server_error'}`));
    return null;
  }
}

/** The person's location as [lng, lat]. */
function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('no geolocation'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      reject,
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

/**
 * "Me too": inside the report's zone it confirms the report and also counts as the person's own report.
 * Outside that zone it only makes the same report at the person's own location.
 */
async function meToo(r) {
  let point;
  try {
    point = await currentPosition();
  } catch {
    toast(t('zone.meTooNeedsLocation'));
    return false;
  }
  if (!cityForPoint(point, app.bundle.cities)) {
    toast(t('errors.outside_area'));
    return false;
  }
  localeForPlace(point);
  const [lng, lat] = point;
  const here = latLngToCell(lat, lng, app.bundle.instance.h3Resolution) === r.zone;
  // Outside that zone the report is made where the person is, so tell them first and let them cancel.
  if (!here && !(await askNotYourZone())) return false;
  try {
    if (here) {
      try {
        await app.store.addEvent(r.id, 'metoo', undefined, { lat, lng });
      } catch (err) {
        if (!['already_done', 'own_report'].includes(err.code)) throw err;
      }
    }
    const turnstileToken = await turnstile();
    const created = await app.store.create({ lat, lng, service: r.service, state: r.state, turnstileToken });
    mine.add(created.id);
    done.add(r.id, 'metoo');
    toast(t(here ? 'zone.meTooHere' : 'zone.meTooYourPlace'));
    await refresh();
    return true;
  } catch (err) {
    toast(t(`errors.${err.code || 'server_error'}`));
    return false;
  }
}

/** Small notice before "me too" outside the report's zone. Resolves true on "I understand", false on cancel. */
function askNotYourZone() {
  return new Promise((resolve) => {
    const dialog = el(
      'dialog',
      { class: 'notice' },
      el('p', {}, t('zone.notYourZone')),
      el(
        'div',
        { class: 'notice-actions' },
        el('button', { class: 'btn', onclick: () => dialog.close('cancel') }, t('zone.notYourZoneCancel')),
        el('button', { class: 'btn btn-primary', onclick: () => dialog.close('ok') }, t('zone.notYourZoneOk')),
      ),
    );
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// ---------- report flow: location, service and state, done ----------

function startReport() {
  location.hash = '#/';
  app.flow = { step: 'locating' };
  renderFlow();
  locate();
}

function cancelFlow() {
  app.flow = null;
  showPick(null);
  closeSheet();
}

function renderFlow() {
  const flow = app.flow;
  const header = (stepNo, title) =>
    el(
      'div',
      { class: 'flow-head' },
      el('span', { class: 'muted small' }, t('report.step', { n: stepNo, total: 2 })),
      el('h2', {}, title),
    );
  const cancel = el('button', { class: 'btn btn-link', onclick: cancelFlow }, t('report.cancel'));

  if (flow.step === 'locating') {
    openSheet(
      el(
        'div',
        {},
        el('h2', {}, `📍 ${t('report.locating')}`),
        el('p', { class: 'muted' }, t('report.zoneOnly')),
        cancel,
      ),
      { modal: false, onClose: cancelFlow },
    );
    return;
  }

  // Only shown when the location could not be read: ask to turn it on, and let them tap the map instead.
  if (flow.step === 'location') {
    openSheet(
      el(
        'div',
        {},
        el('h2', {}, flow.outside ? t('report.outsideTitle') : t('report.enableTitle')),
        el('p', {}, flow.outside ? t('errors.outside_area') : t('report.enableText')),
        flow.outside ? null : enableLocationSteps(),
        flow.outside ? null : el('button', { class: 'btn btn-primary btn-big', onclick: retryLocation }, t('report.tryAgain')),
        el('p', { class: 'muted' }, t('report.orTapMap')),
        cancel,
      ),
      { modal: false, onClose: cancelFlow },
    );
    return;
  }

  if (flow.step === 'service') {
    openSheet(
      el(
        'div',
        {},
        header(1, t('report.whatTitle')),
        el('p', { class: 'muted' }, `📍 ${t('report.inCity', { city: t(`cities.${flow.city}`) })}`),
        el(
          'div',
          { class: 'grid' },
          app.bundle.services.map((s) =>
            el(
              'button',
              {
                class: 'btn btn-tile',
                onclick: () => {
                  flow.service = s.id;
                  flow.step = 'state';
                  renderFlow();
                },
              },
              el('span', { class: 'tile-icon' }, s.icon),
              t(`services.${s.id}`),
            ),
          ),
        ),
        cancel,
      ),
      { onClose: cancelFlow },
    );
    return;
  }

  if (flow.step === 'state') {
    const service = app.bundle.services.find((s) => s.id === flow.service);
    openSheet(
      el(
        'div',
        {},
        header(1, `${service.icon} ${t(`services.${service.id}`)}`),
        el(
          'div',
          { class: 'stack' },
          service.states.map((st) =>
            el(
              'button',
              {
                class: `btn btn-state${st.type === 'positive' ? ' btn-positive' : ''}`,
                disabled: flow.sending,
                onclick: () => submitReport(st.id),
              },
              t(`states.${st.id}`),
            ),
          ),
        ),
        el('div', { id: 'turnstile' }),
        flow.error ? el('p', { class: 'error' }, flow.error) : null,
        el('button', { class: 'btn btn-link', onclick: () => ((flow.step = 'service'), renderFlow()) }, t('report.back')),
        cancel,
      ),
      { onClose: cancelFlow },
    );
    return;
  }

  if (flow.step === 'done') {
    const report = flow.report;
    const city = cityById(report.city);
    const channel = report.type === 'positive' ? null : channelFor(report.city, report.service);
    const folioName = channel ? channel.folioLabel ?? city.folioLabel : city.folioLabel;
    const folioInput = el('input', {
      id: 'folio',
      inputmode: 'text',
      autocomplete: 'off',
      maxlength: '40',
      placeholder: '123456',
    });
    openSheet(
      el(
        'div',
        {},
        header(2, t('report.doneTitle')),
        el('p', {}, t(flow.report?.updated ? 'report.doneUpdated' : 'report.doneText')),
        channel ? el('section', { class: 'card' }, el('h3', {}, t('report.reportOfficially')), channelCard(channel)) : null,
        report.type === 'positive'
          ? null
          : el(
              'form',
              {
                class: 'folio-form',
                onsubmit: async (ev) => {
                  ev.preventDefault();
                  const saved = await sendEvent(report.id, 'folio', folioInput.value);
                  if (saved) flow.report = saved;
                  if (saved) renderFlow();
                },
              },
              el(
                'label',
                { for: 'folio' },
                folioName ? t('report.folioLabel', { label: folioName }) : t('report.folioLabelGeneric'),
              ),
              report.folio
                ? el('p', { class: 'ok' }, t('report.folioSaved', { folio: report.folio }))
                : el('div', { class: 'inline' }, folioInput, el('button', { class: 'btn', type: 'submit' }, t('report.save'))),
              el('p', { class: 'muted small' }, t('report.noPersonalData')),
            ),
        el('div', { class: 'inline' },
          el('button', { class: 'btn btn-primary', onclick: () => shareReport(report) }, t('report.share')),
          el('a', { class: 'btn', href: `#/r/${report.id}`, onclick: cancelFlow }, t('report.viewHistory')),
        ),
        el('a', { class: 'btn btn-link', href: '#/official', onclick: cancelFlow }, t('report.howOfficial')),
        el('button', { class: 'btn btn-link', onclick: cancelFlow }, t('report.close')),
      ),
      { onClose: cancelFlow },
    );
  }
}

/** Reads the device location as soon as a report starts, so nobody has to type an address. */
function locate() {
  const fail = () => {
    if (!app.flow) return;
    Object.assign(app.flow, { step: 'location', outside: false });
    renderFlow();
  };
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (!app.flow || !['locating', 'location'].includes(app.flow.step)) return;
      const point = [pos.coords.longitude, pos.coords.latitude];
      app.map?.flyTo({ center: point, zoom: 14 });
      app.staticMap?.setView(point, 14);
      choosePoint(point);
      localeForPlace(point);
    },
    fail,
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
}

/** Steps to turn on location, for this device first and the others behind "Another device?". */
function enableLocationSteps() {
  const ua = navigator.userAgent;
  const device = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    ? 'iphone'
    : /Android/.test(ua) ? 'android' : 'computer';
  const steps = (id) =>
    el('div', { class: 'howto' },
      el('strong', {}, t(`report.howTo.${id}.title`)),
      el('ol', {}, ['1', '2', '3'].map((n) => el('li', {}, t(`report.howTo.${id}.${n}`)))),
    );
  const others = ['iphone', 'android', 'computer'].filter((id) => id !== device);
  return el('div', {},
    steps(device),
    el('details', { class: 'howto-more' }, el('summary', {}, t('report.howTo.other')), ...others.map(steps)),
    el('p', { class: 'muted small' }, t('report.howTo.off')),
  );
}

function retryLocation() {
  app.flow.step = 'locating';
  renderFlow();
  locate();
}

function choosePoint(lngLat) {
  const city = cityForPoint(lngLat, app.bundle.cities);
  if (!city) {
    Object.assign(app.flow, { step: 'location', outside: true });
    showPick(null);
    renderFlow();
    return;
  }
  app.lastCity = city;
  Object.assign(app.flow, { point: lngLat, city, step: 'service', error: null });
  showPick(lngLat);
  renderFlow();
}

async function submitReport(stateId) {
  const flow = app.flow;
  flow.sending = true;
  flow.error = null;
  renderFlow();
  try {
    const turnstileToken = await turnstile();
    const report = await app.store.create({
      lng: flow.point[0],
      lat: flow.point[1],
      service: flow.service,
      state: stateId,
      turnstileToken,
    });
    mine.add(report.id);
    Object.assign(flow, { step: 'done', report, sending: false });
    showPick(null);
    await refresh();
    renderFlow();
  } catch (err) {
    flow.sending = false;
    flow.error = t(`errors.${err.code || 'server_error'}`);
    renderFlow();
  }
}

/** Cloudflare Turnstile bot check, only when the instance has a site key. */
function turnstile() {
  const siteKey = app.bundle.instance.turnstileSiteKey;
  if (!siteKey) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const render = () =>
      window.turnstile.render('#turnstile', {
        sitekey: siteKey,
        appearance: 'interaction-only',
        callback: resolve,
        'error-callback': () => reject(Object.assign(new Error(), { code: 'bot_check_failed' })),
      });
    if (window.turnstile) return render();
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = render;
    script.onerror = () => reject(Object.assign(new Error(), { code: 'bot_check_failed' }));
    document.head.append(script);
  });
}

function reportUrl(id) {
  return `${location.origin}${location.pathname}#/r/${id}`;
}

async function shareReport(report) {
  const url = reportUrl(report.id);
  const text = `${stateLabel(report)} · ${t(`cities.${report.city}`)} · ${app.bundle.instance.name}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: app.bundle.instance.name, text, url });
      return;
    } catch {
      /* cancelled */
    }
  }
  await navigator.clipboard?.writeText(url);
  toast(t('report.linkCopied'));
}

function shareCityCard() {
  const summaries = Object.fromEntries(
    app.bundle.cities.map((c) => [c.id, citySummary(app.reports, c.id, app.service, Date.now(), app.rules)]),
  );
  const tz = app.bundle.cities[0].timezone;
  const canvas = drawShareCard({
    instanceName: app.bundle.instance.name,
    cities: app.bundle.cities,
    summaries,
    serviceLabel: app.service === 'all' ? t('filters.allServices') : t(`services.${app.service}`),
    stamp: formatDate(Date.now(), tz, true),
    url: `${location.host}${location.pathname}`.replace(/\/$/, ''),
  });
  shareCanvas(canvas, `${app.bundle.instance.id}-${new Date().toISOString().slice(0, 10)}.png`, app.bundle.instance.name);
}

// ---------- pages ----------

async function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [name, arg] = hash.split('/');
  const page = document.getElementById('page');
  if (!name) {
    page.hidden = true;
    return;
  }
  if (app.flow) cancelFlow();
  closeSheet();
  const pages = { r: reportPage, mine: minePage, stats: statsPage, official: officialPage, privacy: privacyPage };
  const render = pages[name];
  if (!render) {
    location.hash = '#/';
    return;
  }
  page.hidden = false;
  page.replaceChildren(el('p', { class: 'muted' }, '…'));
  const content = await render(arg);
  page.replaceChildren(
    el('a', { class: 'btn btn-link back', href: '#/' }, `← ${t('page.backToMap')}`),
    content,
  );
  page.scrollTop = 0;
}

async function reportPage(id) {
  let report;
  try {
    report = await app.store.get(id);
  } catch {
    return el('p', {}, t('errors.not_found'));
  }
  const city = cityById(report.city);
  const tz = city.timezone;
  const now = Date.now();
  const sameZoneService = app.reports.filter((r) => r.zone === report.zone && r.service === report.service);
  const active = isActive(report, now, sameZoneService, app.rules);
  const days = daysOpen(report, now);
  const date = (ms) => formatDate(ms, tz);

  let status;
  if (report.type === 'positive') status = t('detail.statusPositive');
  else if (report.resolvedAt) status = t('detail.statusResolved', { date: date(report.resolvedAt), days });
  else if (active) status = t('detail.statusOpen', { days });
  else if (isTooOld(report, now, app.rules)) status = t('detail.statusExpiredMonth');
  else status = report.type === 'status' ? t('detail.statusExpiredStatus') : t('detail.statusExpiredProblem');

  const summary = [];
  if (report.type !== 'positive') {
    summary.push(t('detail.since', { state: stateLabel(report), date: date(stateSince(report)), days }));
  }
  if (report.folio) {
    summary.push(
      t('detail.folio', { label: city.folioLabel || t('detail.officialTicket'), folio: report.folio }),
    );
  }
  if (report.agencyResolvedAt) {
    summary.push(
      t('detail.agencySaidResolved', {
        agency: report.agency || t('detail.theAgency'),
        date: date(report.agencyResolvedAt),
      }),
    );
  }
  if (report.stillBroken) summary.push(t('detail.stillBroken', { n: report.stillBroken }));
  if (report.type !== 'positive' && isConfirmed(report, app.rules)) summary.push(t('detail.confirmed'));

  const isMine = mine.has(report.id);
  const actions = [];
  const action = (type, label, primary = false) =>
    done.has(report.id, type)
      ? null
      : el(
          'button',
          {
            class: `btn${primary ? ' btn-primary' : ''}`,
            onclick: async () => {
              if (await sendEvent(report.id, type)) route();
            },
          },
          label,
        );
  if (report.type !== 'positive' && !report.resolvedAt) {
    if (!isMine && !done.has(report.id, 'metoo')) {
      actions.push(
        el('button', { class: 'btn btn-primary', onclick: async () => (await meToo(report)) && route() }, t('zone.meToo')),
      );
    }
    actions.push(action('resolved', t('detail.saysResolved')));
    actions.push(action('agency_resolved', t('detail.agencyResolvedButton')));
  }
  if (report.type !== 'positive' && (report.resolvedAt || report.agencyResolvedAt)) {
    actions.push(action('still_broken', t('detail.saysStillBroken')));
  }

  const folioForm =
    report.type !== 'positive' && !report.folio && !report.resolvedAt
      ? (() => {
          const input = el('input', { id: 'folio', maxlength: '40', placeholder: '123456', autocomplete: 'off' });
          return el(
            'form',
            {
              class: 'folio-form',
              onsubmit: async (ev) => {
                ev.preventDefault();
                if (await sendEvent(report.id, 'folio', input.value)) route();
              },
            },
            el(
              'label',
              { for: 'folio' },
              city.folioLabel ? t('report.folioLabel', { label: city.folioLabel }) : t('report.folioLabelGeneric'),
            ),
            el('div', { class: 'inline' }, input, el('button', { class: 'btn', type: 'submit' }, t('report.save'))),
            el('p', { class: 'muted small' }, t('report.noPersonalData')),
          );
        })()
      : null;

  const timeline = report.events.map((e) =>
    el(
      'li',
      {},
      el('span', { class: 'muted small' }, formatDate(e.at, tz, true)),
      el('span', {}, eventText(e)),
    ),
  );
  if (report.resolvedAt) {
    timeline.push(
      el('li', {}, el('span', { class: 'muted small' }, formatDate(report.resolvedAt, tz, true)), el('span', {}, t('events.markedResolved'))),
    );
  }

  return el(
    'article',
    { class: 'detail' },
    el('h1', {}, `${serviceIcon(report.service)} ${stateLabel(report)}`),
    el('p', { class: 'muted' }, zoneTitle(report.city, report.zone)),
    el('p', { class: 'pill' }, status),
    summary.length ? el('p', { class: 'summary' }, summary.join(' ')) : null,
    actions.filter(Boolean).length ? el('div', { class: 'inline wrap' }, actions) : null,
    folioForm,
    el('h2', {}, t('detail.history')),
    el('ul', { class: 'timeline' }, timeline),
    el('button', { class: 'btn btn-link', onclick: () => shareReport(report) }, t('report.share')),
  );
}

async function minePage() {
  const ids = mine.list();
  const all = app.store.mode === 'live' ? await app.store.list('all') : app.reports;
  const reports = all.filter((r) => ids.includes(r.id)).sort((a, b) => b.createdAt - a.createdAt);
  return el(
    'section',
    {},
    el('h1', {}, t('menu.mine')),
    el('p', { class: 'muted' }, t('mine.explain')),
    reports.length ? el('ul', { class: 'list' }, reports.map((r) => reportRow(r))) : el('p', {}, t('mine.empty')),
  );
}

async function statsPage() {
  const all = app.store.mode === 'live' ? await app.store.list('all') : app.reports;
  const now = Date.now();
  const problems = all.filter((r) => r.type !== 'positive');
  const median = (values) => {
    if (!values.length) return '—';
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const cityBlocks = app.bundle.cities.map((city) => {
    const list = problems.filter((r) => r.city === city.id);
    const zones = groupByZone(all.filter((r) => r.city === city.id));
    const openNow = [...zones.values()].reduce(
      (sum, z) => sum + activeReports(z, now, app.rules).filter((r) => r.type !== 'positive').length,
      0,
    );
    const resolved = list.filter((r) => r.resolvedAt);
    const withFolio = list.filter((r) => r.folio).length;
    const rows = app.bundle.services.map((s) => {
      const bySvc = list.filter((r) => r.service === s.id);
      return el(
        'tr',
        {},
        el('td', {}, `${s.icon} ${t(`services.${s.id}`)}`),
        el('td', {}, String(bySvc.length)),
        el('td', {}, String(bySvc.filter((r) => r.resolvedAt).length)),
      );
    });
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, t(`cities.${city.id}`)),
      el(
        'div',
        { class: 'numbers' },
        number(list.length, t('stats.reports')),
        number(openNow, t('stats.openNow')),
        number(resolved.length, t('stats.resolved')),
        number(median(resolved.map((r) => daysOpen(r, now))), t('stats.medianDays')),
        number(withFolio, t('stats.withFolio')),
      ),
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, el('th', {}, t('stats.service')), el('th', {}, t('stats.reports')), el('th', {}, t('stats.resolved')))),
        el('tbody', {}, rows),
      ),
    );
  });

  const href =
    app.store.mode === 'live'
      ? app.store.exportUrl()
      : app.store.exportUrl(all, (zone) => cellToLatLng(zone));
  return el(
    'section',
    {},
    el('h1', {}, t('menu.stats')),
    el('p', { class: 'muted' }, t('stats.explain')),
    ...cityBlocks,
    el('a', { class: 'btn btn-primary', href, download: `${app.bundle.instance.id}-reports.csv` }, t('stats.download')),
    el('p', { class: 'muted small' }, t('stats.downloadNote')),
  );
}

function number(value, label) {
  return el('div', { class: 'number' }, el('strong', {}, String(value)), el('span', { class: 'muted small' }, label));
}

/** Who to call and what to have at hand, for one official channel. */
function channelCard(ch) {
  const list = (items) => (Array.isArray(items) ? items : []);
  return el(
    'div',
    { class: 'channel' },
    el('strong', {}, ch.name),
    el('div', { class: 'inline' },
      ch.phone ? el('a', { class: 'btn btn-primary', href: `tel:${ch.phone}` }, `📞 ${t('official.call', { phone: ch.phoneLabel || ch.phone })}`) : null,
      ch.web ? el('a', { class: 'btn', href: ch.web, target: '_blank', rel: 'noopener' }, t('official.online')) : null,
    ),
    el('ol', {}, list(pick(ch.steps)).map((step) => el('li', {}, step))),
    list(pick(ch.needs)).length
      ? el('div', {}, el('span', { class: 'muted small' }, t('official.needs')), el('ul', {}, list(pick(ch.needs)).map((n) => el('li', {}, n))))
      : null,
  );
}

function channelFor(cityId, serviceId) {
  const city = cityById(cityId);
  return city?.officialChannels.find((ch) => ch.services.includes(serviceId)) || null;
}

async function officialPage() {
  const myCity = app.lastCity;
  const cities = [...app.bundle.cities].sort((a, b) => (b.id === myCity) - (a.id === myCity));
  const blocks = cities.map((city) =>
    el(
      'section',
      { class: 'card' },
      el('h2', {}, t(`cities.${city.id}`)),
      el(
        'ul',
        { class: 'list' },
        app.bundle.services.map((s) => {
          const channels = city.officialChannels.filter((ch) => ch.services.includes(s.id));
          return el(
            'li',
            { class: 'row-block' },
            el('strong', {}, `${s.icon} ${t(`services.${s.id}`)}`),
            el('span', {}, `${t('official.agency')}: ${city.agencies?.[s.id] || t('official.pending')}`),
            channels.length
              ? channels.map(channelCard)
              : el('span', { class: 'muted' }, t('official.channelPending')),
          );
        }),
      ),
    ),
  );
  return el('section', {}, el('h1', {}, t('menu.official')), el('p', { class: 'muted' }, t('official.explain')), ...blocks);
}

async function privacyPage() {
  const points = t('privacy.points').split('|');
  return el(
    'section',
    {},
    el('h1', {}, t('menu.privacy')),
    el('p', {}, t('privacy.intro')),
    el('ul', {}, points.map((p) => el('li', {}, p))),
    el('p', { class: 'muted small' }, t('privacy.draft')),
  );
}

// ---------- sheet, toast and DOM helpers ----------

let sheetClose = null;

function openSheet(content, { onClose } = {}) {
  const sheet = document.getElementById('sheet');
  sheet.replaceChildren(
    el('button', { class: 'sheet-close', 'aria-label': t('report.close'), onclick: () => (onClose ? onClose() : closeSheet()) }, '×'),
    content,
  );
  sheet.hidden = false;
  sheetClose = onClose || null;
}

function closeSheet() {
  const sheet = document.getElementById('sheet');
  sheet.hidden = true;
  sheet.replaceChildren();
  sheetClose = null;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('sheet').hidden) (sheetClose || closeSheet)();
});

function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (box.hidden = true), 3500);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}
