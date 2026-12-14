// Capture view without WebGL: draws the daily picture with plain map tiles and SVG hexagons.
// The browser that takes the daily Facebook picture can come without WebGL, and then MapLibre can't draw.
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
  const left = cx - width / 2;
  const top = cy - height / 2;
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
  const { features, counts } = featuresFor(zoom);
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
  container.append(svg);

  const credit = document.createElement('div');
  credit.textContent = [TILES_CREDIT, ...credits].join(' · ');
  credit.style.cssText = 'position:absolute;right:0;bottom:0;background:rgba(255,255,255,.8);font:11px system-ui,sans-serif;padding:2px 6px;color:#333';
  container.append(credit);

  return Promise.race([Promise.all(loads), new Promise((done) => setTimeout(done, 15000))]);
}
