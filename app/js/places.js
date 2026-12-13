// Neighborhood (colonia) names for a zone, read from the same OpenStreetMap vector tiles the map already uses.
// It looks at the place labels (suburb, quarter, neighbourhood) near the zone's center and takes the closest one.
// No extra service and no stored dataset: names come from OpenStreetMap (ODbL), already credited on the map.
// SPDX-License-Identifier: AGPL-3.0-only

const ZOOM = 14; // the tiles' most detailed level, where neighborhood labels live
const MAX_METERS = 1200; // farther than this, the label probably belongs to another neighborhood
const CLASSES = new Set(['neighbourhood', 'quarter', 'suburb']);

const tileCache = new Map(); // tile url -> Promise<places[]>
const nameCache = new Map(); // "lng,lat,locale" -> Promise<string|null>

/**
 * Closest neighborhood name to [lng, lat], or null when none is near or the tiles can't be read.
 * `accept(place)` can drop labels, e.g. ones across the border in another city.
 */
export function placeName(map, [lng, lat], locale, accept = () => true, cacheKey = '') {
  const key = `${lng.toFixed(5)},${lat.toFixed(5)},${locale},${cacheKey}`;
  if (!nameCache.has(key)) nameCache.set(key, findName(map, lng, lat, locale, accept).catch(() => null));
  return nameCache.get(key);
}

async function findName(map, lng, lat, locale, accept) {
  const template = tileTemplate(map);
  if (!template) return null;
  const dLat = MAX_METERS / 111320;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const [x0, x1] = [lngToX(lng - dLng), lngToX(lng + dLng)];
  const [y0, y1] = [latToY(lat + dLat), latToY(lat - dLat)];
  const tiles = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
  const places = (await Promise.all(tiles.map(([x, y]) => tilePlaces(template, x, y)))).flat();
  let best = null;
  for (const p of places) {
    if (!accept(p)) continue;
    const d = meters(lng, lat, p.lng, p.lat);
    if (d <= MAX_METERS && (!best || d < best.d)) best = { d, p };
  }
  if (!best) return null;
  return best.p.names[`name:${locale}`] || best.p.names.name || null;
}

function tileTemplate(map) {
  const sources = map.getStyle()?.sources || {};
  for (const id of Object.keys(sources)) {
    if (sources[id].type !== 'vector') continue;
    const tiles = map.getSource(id)?.tiles;
    if (tiles?.length) return tiles[0];
  }
  return null;
}

function tilePlaces(template, x, y) {
  const url = template.replace('{z}', ZOOM).replace('{x}', x).replace('{y}', y);
  if (!tileCache.has(url)) {
    tileCache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => (buf ? readPlaces(new Uint8Array(buf), x, y) : []))
        .catch(() => []),
    );
  }
  return tileCache.get(url);
}

// ---------- tiles and distances ----------

function lngToX(lng) {
  return Math.floor(((lng + 180) / 360) * 2 ** ZOOM);
}

function latToY(lat) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** ZOOM);
}

function meters(lng1, lat1, lng2, lat2) {
  const k = Math.PI / 180;
  const x = (lng2 - lng1) * k * Math.cos(((lat1 + lat2) / 2) * k);
  const y = (lat2 - lat1) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

// ---------- a small reader for the "place" layer of a Mapbox Vector Tile (protobuf) ----------

/** Place points in a tile: [{ lng, lat, names: { name, 'name:es', ... } }], only neighborhood-like classes. */
export function readPlaces(bytes, tileX, tileY) {
  const out = [];
  const r = reader(bytes);
  while (r.more()) {
    const [field, wire] = r.tag();
    if (field === 3 && wire === 2) readLayer(r.sub(), tileX, tileY, out);
    else r.skip(wire);
  }
  return out;
}

function readLayer(r, tileX, tileY, out) {
  let name = '';
  let extent = 4096;
  const keys = [];
  const values = [];
  const features = [];
  while (r.more()) {
    const [field, wire] = r.tag();
    if (field === 1 && wire === 2) name = r.string();
    else if (field === 2 && wire === 2) features.push(r.bytes());
    else if (field === 3 && wire === 2) keys.push(r.string());
    else if (field === 4 && wire === 2) values.push(readValue(r.sub()));
    else if (field === 5 && wire === 0) extent = r.varint();
    else r.skip(wire);
  }
  if (name !== 'place') return;
  for (const f of features) {
    const fr = reader(f);
    let tags = [];
    let geometry = [];
    while (fr.more()) {
      const [field, wire] = fr.tag();
      if (field === 2 && wire === 2) tags = fr.packed();
      else if (field === 4 && wire === 2) geometry = fr.packed();
      else fr.skip(wire);
    }
    const props = {};
    for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
    if (!CLASSES.has(props.class) || !props.name || geometry.length < 3) continue;
    // First command is MoveTo; its first point is enough for a label.
    const px = zigzag(geometry[1]);
    const py = zigzag(geometry[2]);
    const n = 2 ** ZOOM;
    const lng = ((tileX + px / extent) / n) * 360 - 180;
    const yy = Math.PI * (1 - (2 * (tileY + py / extent)) / n);
    const lat = (Math.atan(Math.sinh(yy)) * 180) / Math.PI;
    const names = {};
    for (const [k, v] of Object.entries(props)) if (k === 'name' || k.startsWith('name:')) names[k] = v;
    out.push({ lng, lat, names });
  }
}

function readValue(r) {
  let v = null;
  while (r.more()) {
    const [field, wire] = r.tag();
    if (field === 1 && wire === 2) v = r.string();
    else if (field === 2 && wire === 5) v = r.float();
    else if (field === 3 && wire === 1) v = r.double();
    else if ((field === 4 || field === 5) && wire === 0) v = r.varint();
    else if (field === 6 && wire === 0) v = zigzag(r.varint());
    else if (field === 7 && wire === 0) v = r.varint() === 1;
    else r.skip(wire);
  }
  return v;
}

function zigzag(n) {
  return (n >>> 1) ^ -(n & 1);
}

function reader(bytes, start = 0, end = bytes.length) {
  let pos = start;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const r = {
    more: () => pos < end,
    varint() {
      let result = 0;
      let shift = 0;
      let b;
      do {
        b = bytes[pos++];
        result += (b & 0x7f) * 2 ** shift;
        shift += 7;
      } while (b & 0x80);
      return result;
    },
    tag() {
      const t = r.varint();
      return [Math.floor(t / 8), t & 7];
    },
    bytes() {
      const len = r.varint();
      const b = bytes.subarray(pos, pos + len);
      pos += len;
      return b;
    },
    sub() {
      const len = r.varint();
      const s = reader(bytes, pos, pos + len);
      pos += len;
      return s;
    },
    string() {
      return new TextDecoder().decode(r.bytes());
    },
    packed() {
      const s = r.sub();
      const list = [];
      while (s.more()) list.push(s.varint());
      return list;
    },
    float() {
      const v = view.getFloat32(pos, true);
      pos += 4;
      return v;
    },
    double() {
      const v = view.getFloat64(pos, true);
      pos += 8;
      return v;
    },
    skip(wire) {
      if (wire === 0) r.varint();
      else if (wire === 1) pos += 8;
      else if (wire === 2) pos += r.varint();
      else if (wire === 5) pos += 4;
      else throw new Error(`bad wire type ${wire}`);
    },
  };
  return r;
}
