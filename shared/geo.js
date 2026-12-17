// Geometry helpers shared by the app and the API.
// SPDX-License-Identifier: AGPL-3.0-only

/** Ray-casting point-in-polygon for a GeoJSON Polygon (first ring = outer, others = holes). */
export function pointInPolygon([lng, lat], polygon) {
  const [outer, ...holes] = polygon.coordinates;
  if (!inRing(lng, lat, outer)) return false;
  return !holes.some((ring) => inRing(lng, lat, ring));
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Returns the id of the city whose boundary contains the point, or null. */
export function cityForPoint(lngLat, cities) {
  const city = cities.find((c) => c.boundary && pointInPolygon(lngLat, c.boundary));
  return city ? city.id : null;
}
