// The map without WebGL, drawn with plain map tiles and SVG hexagons: the daily picture (drawStaticMap)
// and a simple map to use the site (createStaticMap), for browsers where MapLibre can't draw.
// SPDX-License-Identifier: AGPL-3.0-only

const TILE = 256;
// MapLibre's zoom levels count a 512 px world, raster tiles a 256 px one: use MapLibre's, so the same
// zoom gives the same view as the live map.
const WORLD = 512;
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILES_CREDIT = '© OpenStreetMap';

/** True when this browser can make a WebGL context, which MapLibre needs. */
export function hasWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

// Web Mercator, in pixels at zoom 0.
const toX = (lng) => ((lng + 180) / 360) * WORLD;
const toY = (lat) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD;
};
const toLng = (x) => (x / WORLD) * 360 - 180;
const toLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;

/**
 * Draws one view into `container`: tiles, hexagons, counts, an optional picked point and the credits.
 * left/top: the view's top-left corner in world pixels at `zoom`. Returns the tile loads and px().
 */
function renderView({ container, left, top, zoom, width, height, features, counts, pick, credits }) {
  const scale = 2 ** zoom;
  const px = ([lng, lat]) => [toX(lng) * scale - left, toY(lat) * scale - top];

  container.replaceChildren();
  container.style.overflow = 'hidden';
  container.style.background = '#eef0f2';

  // Base map tiles, at the zoom level just above and scaled down to the exact zoom, so labels stay sharp.
  const z = Math.max(0, Math.ceil(zoom + 1));
  const size = TILE * 2 ** (zoom + 1 - z);
  const loads = [];
  for (let tx = Math.floor(left / size); tx <= Math.floor((left + width) / size); tx++) {
    for (let ty = Math.floor(top / size); ty <= Math.floor((top + height) / size); ty++) {
      if (ty < 0 || ty >= 2 ** z) continue;
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      img.referrerPolicy = 'strict-origin-when-cross-origin';
      img.style.cssText = `position:absolute;left:${tx * size - left}px;top:${ty * size - top}px;width:${size + 0.5}px;height:${size + 0.5}px;filter:grayscale(1) brightness(1.12) contrast(0.8)`;
      loads.push(new Promise((done) => { img.onload = img.onerror = done; }));
      img.src = TILES.replace('{z}', z).replace('{x}', ((tx % 2 ** z) + 2 ** z) % 2 ** z).replace('{y}', ty);
      container.append(img);
    }
  }

  // Hexagons and their report counts.
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.style.cssText = 'position:absolute;left:0;top:0';
  for (const f of features) {
    const poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('points', f.geometry.coordinates[0].map((c) => px(c).join(',')).join(' '));
    poly.setAttribute('fill', f.properties.fill);
    poly.setAttribute('fill-opacity', '0.55');
    poly.setAttribute('stroke', f.properties.fill);
    poly.setAttribute('stroke-width', '1.5');
    svg.append(poly);
  }
  for (const f of counts) {
    const [x, y] = px(f.geometry.coordinates);
    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', x);
    text.setAttribute('y', y);
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    text.setAttribute('style', 'font: bold 13px system-ui, sans-serif; fill: #202124; stroke: #fff; stroke-width: 3px; paint-order: stroke');
    text.textContent = f.properties.count;
    svg.append(text);
  }
  if (pick) {
    const [x, y] = px(pick);
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    dot.setAttribute('r', 9);
    dot.setAttribute('style', 'fill:#1a73e8;stroke:#fff;stroke-width:3px');
    svg.append(dot);
  }
  container.append(svg);

  const credit = document.createElement('div');
  credit.textContent = [TILES_CREDIT, ...credits].join(' · ');
  credit.style.cssText = 'position:absolute;right:0;bottom:0;background:rgba(255,255,255,.8);font:11px system-ui,sans-serif;padding:2px 6px;color:#333';
  container.append(credit);

  return { loads, px };
}

/**
 * Draws the map into `container` and resolves once the tiles have loaded (or failed).
 * points: [lng, lat] of the reports to fit; center/maxZoom: the default view;
 * featuresFor(zoom): { features, counts } like the live map's sources at that zoom.
 */
export function drawStaticMap({ container, points, center, maxZoom, padding = 70, featuresFor, credits = [] }) {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const all = [center, ...points];
  const xs = all.map(([lng]) => toX(lng));
  const ys = all.map(([, lat]) => toY(lat));
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const fit = Math.log2(Math.min((width - 2 * padding) / (spanX || 1e-9), (height - 2 * padding) / (spanY || 1e-9)));
  const zoom = Math.min(maxZoom, fit);
  const scale = 2 ** zoom;
  const cx = points.length ? ((Math.max(...xs) + Math.min(...xs)) / 2) * scale : toX(center[0]) * scale;
  const cy = points.length ? ((Math.max(...ys) + Math.min(...ys)) / 2) * scale : toY(center[1]) * scale;
  const { loads } = renderView({
    container, left: cx - width / 2, top: cy - height / 2, zoom, width, height, ...featuresFor(zoom), credits,
  });
  return Promise.race([Promise.all(loads), new Promise((done) => setTimeout(done, 15000))]);
}

/** True when the point (x, y) is inside the polygon (a list of [x, y]). */
function inside([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * A simple map to use the site without WebGL: drag to move, buttons and the mouse wheel to zoom, and taps.
 * featuresFor(zoom): { features, counts } like the live map's sources at that zoom, read on every draw.
 * onClick(lngLat, feature): a tap on the map, with the hexagon under it or null.
 * Returns setView(center, zoom), redraw() and setPick(lngLat or null).
 */
export function createStaticMap({ container, center, zoom, minZoom = 3, maxZoom = 18, featuresFor, credits = [], onClick }) {
  const view = { center, zoom };
  let pick = null;
  let drawn = null;
  const stage = document.createElement('div');
  stage.style.cssText = 'position:absolute;inset:0;touch-action:none;cursor:grab;user-select:none';
  const zoomButton = (label, by) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-label', label === '+' ? 'Zoom in' : 'Zoom out');
    b.style.cssText = 'display:block;width:32px;height:32px;border:0;background:#fff;font:bold 18px system-ui,sans-serif;color:#333;cursor:pointer';
    b.addEventListener('click', () => setView(view.center, view.zoom + by));
    return b;
  };
  const controls = document.createElement('div');
  controls.style.cssText = 'position:absolute;top:10px;right:10px;border-radius:4px;overflow:hidden;box-shadow:0 0 0 2px rgba(0,0,0,.1);z-index:1';
  controls.append(zoomButton('+', 1), zoomButton('−', -1));
  container.replaceChildren(stage, controls);

  function draw() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    const scale = 2 ** view.zoom;
    const left = toX(view.center[0]) * scale - width / 2;
    const top = toY(view.center[1]) * scale - height / 2;
    const { features, counts } = featuresFor(view.zoom);
    const { px } = renderView({ container: stage, left, top, zoom: view.zoom, width, height, features, counts, pick, credits });
    stage.style.transform = '';
    drawn = { left, top, scale, features, px };
  }
  const toLngLat = (x, y) => [toLng((drawn.left + x) / drawn.scale), toLat((drawn.top + y) / drawn.scale)];
  function setView(c, z) {
    view.center = c;
    view.zoom = Math.max(minZoom, Math.min(maxZoom, z));
    draw();
  }

  let press = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    press = { x: e.clientX, y: e.clientY, moved: false };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!press) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 6) return;
    press.moved = true;
    stage.style.cursor = 'grabbing';
    stage.style.transform = `translate(${dx}px,${dy}px)`;
  });
  stage.addEventListener('pointerup', (e) => {
    if (!press) return;
    const { x, y, moved } = press;
    press = null;
    stage.style.cursor = 'grab';
    const rect = container.getBoundingClientRect();
    if (moved) {
      setView(toLngLat(rect.width / 2 - (e.clientX - x), rect.height / 2 - (e.clientY - y)), view.zoom);
      return;
    }
    const point = [e.clientX - rect.left, e.clientY - rect.top];
    const feature = [...drawn.features].reverse().find((f) => inside(point, f.geometry.coordinates[0].map(drawn.px))) || null;
    onClick?.(toLngLat(...point), feature);
  });
  stage.addEventListener('pointercancel', () => {
    press = null;
    stage.style.transform = '';
  });
  let wheelAt = 0;
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (Date.now() - wheelAt < 250) return;
    wheelAt = Date.now();
    setView(view.center, view.zoom + (e.deltaY < 0 ? 1 : -1));
  }, { passive: false });
  window.addEventListener('resize', () => draw());

  draw();
  return {
    setView,
    redraw: draw,
    setPick(lngLat) {
      pick = lngLat;
      draw();
    },
  };
}
