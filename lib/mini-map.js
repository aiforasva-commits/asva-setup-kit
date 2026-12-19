// lib/mini-map.js
// The home page's mini National Overview map needs only each hex's centre and
// grade, not the ~800 KB data.json. scripts/fetch-data.js writes this compact
// form to mini-map.json at build time (about 25 KB, much less gzipped).
//
// Shape: { r, x0, y0, w, h, hexes: [[name, cx, cy, grade], ...] }
//   r      hex radius (centre to corner) in the map's own units
//   x0..h  the map's bounding box, for the SVG viewBox
//   grade  the build-time grade ('' if none); the page overlays live ratings.

export function buildMiniMap(hexMap) {
  const hexes = [];
  let r = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const h of hexMap || []) {
    if (!h || !h.pts || !h.name) continue;
    const nums = String(h.pts).trim().split(/[\s,]+/).map(Number);
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i + 1 < nums.length; i += 2) { sx += nums[i]; sy += nums[i + 1]; n++; }
    if (!n) continue;
    const cx = sx / n, cy = sy / n;
    if (!r) r = Math.hypot(nums[0] - cx, nums[1] - cy);
    minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
    minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
    hexes.push([h.name, Math.round(cx * 10) / 10, Math.round(cy * 10) / 10, h.asvaGrade || '']);
  }
  const round = v => Math.round(v * 10) / 10;
  return {
    r: round(r),
    x0: round(minX - r), y0: round(minY - r),
    w: round(maxX - minX + 2 * r), h: round(maxY - minY + 2 * r),
    hexes,
  };
}
