// Makes a QR code from a short text, without any outside package. The customer screen and the phone alerts use it.

/** For each size, 1 to 10: letters in all, letters of error correction in each block, and how many blocks. Medium error correction, which survives a scratch. */
const SIZE = [[26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4], [196, 18, 4], [242, 22, 4], [292, 22, 5], [346, 26, 5]];
/** Where the small squares that keep it straight are centred. */
const MARKS = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
/** The eight patterns that can be laid over the dots, so there are no big blank patches. */
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

/** Multiply two numbers in the field that error correction uses. */
function times(a, b) { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >>> 7) * 0x11d); r ^= ((b >>> i) & 1) * a; } return r & 255; }
/** The extra letters that let a damaged code still be read. */
function repair(data, n) {
  const by = Array(n).fill(0); by[n - 1] = 1; let root = 1; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { by[j] = times(by[j], root); if (j + 1 < n) by[j] ^= by[j + 1]; } root = times(root, 2); }
  const out = Array(n).fill(0); for (const d of data) { const f = d ^ out.shift(); out.push(0); by.forEach((c, i) => { out[i] ^= times(c, f); }); } return out;
}
/** The text as numbers, with its length in front and padding behind, cut into blocks and woven together. */
function letters(bytes, v) {
  const [all, fix, blocks] = SIZE[v - 1], room = all - fix * blocks, bits = []; const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) put(b, 8); put(0, Math.min(4, room * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((t, b) => t * 2 + b, 0)); for (let p = 0xec; data.length < room; p ^= 0xec ^ 0x11) data.push(p);
  const short = blocks - (all % blocks), size = Math.floor(all / blocks), parts = []; let at = 0; for (let i = 0; i < blocks; i++) { const d = data.slice(at, at += size - fix + (i < short ? 0 : 1)); parts.push([d, repair(d, fix)]); }
  const out = []; for (const k of [0, 1]) for (let i = 0; i <= size; i++) for (const p of parts) if (i < p[k].length) out.push(p[k][i]); return out;
}
/** How hard a pattern is to read: long runs, blocks of one colour, false corners and too much of either colour all count against it. */
function score(g) {
  const n = g.length, turned = g.map((_, x) => g.map(r => r[x])); let s = 0, dark = 0;
  for (const rows of [g, turned]) for (const r of rows) { for (const m of r.join('').matchAll(/0{5,}|1{5,}/g)) s += m[0].length - 2; for (const m of [...r.join('').matchAll(/(?=10111010000|00001011101)/g)]) s += m ? 40 : 0; }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { dark += g[y][x]; if (y && x && g[y][x] === g[y - 1][x] && g[y][x] === g[y][x - 1] && g[y][x] === g[y - 1][x - 1]) s += 3; }
  return s + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}
/** The code as rows of 1 and 0. Throws if the text is too long to scan easily. */
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)], v = SIZE.findIndex(([all, fix, blocks], i) => bytes.length <= all - fix * blocks - (i < 9 ? 2 : 3)) + 1; if (!v) throw new Error('That is too long for a QR code');
  const n = v * 4 + 17, g = Array.from({ length: n }, () => Array(n).fill(0)), fixed = Array.from({ length: n }, () => Array(n).fill(false)); const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { g[y][x] = on ? 1 : 0; fixed[y][x] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  const m = MARKS[v - 1], last = m.length - 1; m.forEach((cx, i) => m.forEach((cy, j) => { if ((!i && !j) || (!i && j === last) || (i === last && !j)) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1); }));
  /** Write which pattern was used, twice. */
  const format = mask => { let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const b = ((mask << 10) | r) ^ 0x5412, bit = i => (b >>> i) & 1; for (let i = 0; i <= 5; i++) set(8, i, bit(i)); set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i)); for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i)); for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i)); set(8, n - 8, 1); };
  format(0); if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const b = (v << 12) | r; for (let i = 0; i < 18; i++) { const on = (b >>> i) & 1, p = n - 11 + (i % 3), q = Math.floor(i / 3); set(p, q, on); set(q, p, on); } }
  const all = letters(bytes, v); let i = 0; for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) { const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - k : k; if (!fixed[y][x] && i < all.length * 8) { g[y][x] = (all[i >>> 3] >>> (7 - (i & 7))) & 1; i++; } } }
  const lay = mask => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) g[y][x] ^= 1; };
  let best = 0, least = Infinity; for (let k = 0; k < 8; k++) { lay(k); format(k); const s = score(g); if (s < least) { least = s; best = k; } lay(k); } lay(best); format(best); return g;
}
/** The dots as one line of drawing, with a quiet edge of four all round. */
export const qrPath = text => { const g = qr(text); return { size: g.length + 8, path: g.map((r, y) => [...r.join('').matchAll(/1+/g)].map(m => `M${m.index + 4} ${y + 4}h${m[0].length}v1h-${m[0].length}z`).join('')).join('') }; };
