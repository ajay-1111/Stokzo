// Finds gaps on a shelf by comparing a photo with one taken when the shelf was full. It runs in the browser, so no photo has to leave the shop.

/** A picture is { w, h, light }: light is one number, 0 to 255, for each dot. Colours are not needed. */
export function lightOf(rgba, w, h) { const light = new Float32Array(w * h); for (let i = 0; i < light.length; i++) light[i] = rgba[i * 4] * .299 + rgba[i * 4 + 1] * .587 + rgba[i * 4 + 2] * .114; return { w, h, light }; }
/** One part of a picture as a small grid of numbers. x, y, w and h are fractions of the picture. */
function patch(p, b, across, down) {
  const out = []; for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    const x0 = Math.floor((b.x + (b.w * i) / across) * p.w), x1 = Math.max(x0 + 1, Math.floor((b.x + (b.w * (i + 1)) / across) * p.w)), y0 = Math.floor((b.y + (b.h * j) / down) * p.h), y1 = Math.max(y0 + 1, Math.floor((b.y + (b.h * (j + 1)) / down) * p.h)); let t = 0, n = 0;
    for (let y = Math.max(0, y0); y < Math.min(p.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(p.w, x1); x++) { t += p.light[y * p.w + x]; n++; } out.push(n ? t / n : 0);
  } return out;
}
/** The average, and how much the numbers vary. */
function shape(v) { const mean = v.reduce((t, x) => t + x, 0) / v.length; return { mean, spread: Math.sqrt(v.reduce((t, x) => t + (x - mean) ** 2, 0) / v.length) }; }
/** How alike two patches are, 0 to 1, whatever the light in the room. */
function alike(a, b) { const s = shape(a), t = shape(b); if (s.spread < 2 && t.spread < 2) return Math.abs(s.mean - t.mean) < 25 ? 1 : 0; if (s.spread < 2 || t.spread < 2) return 0; return Math.max(0, a.reduce((sum, x, i) => sum + (x - s.mean) * (b[i] - t.mean), 0) / a.length / (s.spread * t.spread)); }
/** The best match of one part, allowing for the camera being held a little differently. */
function bestMatch(full, now, b) { const want = patch(full, b, 8, 12); let best = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const s = alike(want, patch(now, { ...b, x: b.x + dx * .012, y: b.y + dy * .012 }, 8, 12)); if (s > best) best = s; } return best; }
/** Judge each box in columns, so a half-empty shelf is seen as half empty. Returns [{ ...box, full }] with full from 0 to 1. */
export function gaps(full, now, boxes, { columns = 5, same = .55 } = {}) {
  return boxes.map(b => { let kept = 0; for (let i = 0; i < columns; i++) if (bestMatch(full, now, { x: b.x + (b.w * i) / columns, y: b.y, w: b.w / columns, h: b.h }) >= same) kept++; return { ...b, full: kept / columns }; });
}
