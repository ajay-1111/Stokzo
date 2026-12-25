// Draws the diagrams in the design document. Give it boxes on a grid and arrows between them.
/** Make text safe to put in a page. */
export const safe = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Break words into lines of at most n letters. */
const lines = (s, n) => String(s).split(' ').reduce((a, w) => { if (a.length && `${a.at(-1)} ${w}`.length <= n) a[a.length - 1] += ` ${w}`; else a.push(w); return a; }, []);
const CW = 240, RH = 112, W = 164, PAD = 16;
/** Text on one or more lines, centred on a point. */
const words = (x, y, list, size, extra = '') => list.map((l, i) => `<text x="${x}" y="${y + i * (size + 3)}" text-anchor="middle" font-size="${size}" ${extra}>${safe(l)}</text>`).join('');
/** How each kind of box looks: key (the point of the picture), data (a store), ask (a decision), stop (a refusal), out (somebody else's system). */
const LOOK = { key: 'fill="url(#ember)"', data: 'fill="#fbf1f3" stroke="#dcaab8"', ask: 'fill="#fff8ea" stroke="#e9b44c"', stop: 'fill="#fff" stroke="#cf3f1b" stroke-dasharray="5 4"', out: 'fill="#fff" stroke="#b9a7ad" stroke-dasharray="2 3"', '': 'fill="#fff" stroke="#dccfd3"' };

/**
 * A flow. nodes: { id: [column, row, 'Title', 'small text', kind] }. arrows: [[from, to, 'label', 'dash']].
 * Arrows go straight along a row or column, and turn one corner otherwise.
 */
export function flow(claim, nodes, arrows, groups = []) {
  const N = Object.fromEntries(Object.entries(nodes).map(([k, [c, r, title, sub = '', kind = '']]) => {
    const t = lines(title, 21), s = sub ? lines(sub, 28) : [], h = Math.max(46, 18 + t.length * 16 + s.length * 14) + (kind === 'data' ? 9 : 0); return [k, { x: PAD + c * CW + W / 2 + 8, y: PAD + r * RH + 42, h, t, s, kind }];
  }));
  const w = Math.max(...Object.values(N).map(n => n.x)) + W / 2 + PAD + 8, h = Math.max(...Object.values(N).map(n => n.y + n.h / 2)) + PAD + 6;
  const box = n => { const top = n.y - n.h / 2, ty = n.y - ((n.t.length * 16 + n.s.length * 14) / 2) + 12; return `<g>${n.kind === 'data' ? `<path d="M${n.x - W / 2} ${top + 7}a${W / 2} 7 0 0 1 ${W} 0v${n.h - 14}a${W / 2} 7 0 0 1 ${-W} 0z" ${LOOK.data}/><path d="M${n.x - W / 2} ${top + 7}a${W / 2} 7 0 0 0 ${W} 0" fill="none" stroke="#dcaab8"/>` : `<rect x="${n.x - W / 2}" y="${top}" width="${W}" height="${n.h}" rx="${n.kind === 'ask' ? 23 : 9}" ${LOOK[n.kind] ?? LOOK['']}/>`}${words(n.x, ty + (n.kind === 'data' ? 6 : 0), n.t, 13, `font-weight="600" fill="${n.kind === 'key' ? '#fff' : '#1c1014'}"`)}${words(n.x, ty + n.t.length * 16 + (n.kind === 'data' ? 6 : 0) - 1, n.s, 11, `fill="${n.kind === 'key' ? '#ffe9e0' : '#6d5b60'}"`)}</g>`; };
  const arrow = ([a, b, label = '', dash]) => {
    const p = N[a], q = N[b]; if (!p || !q) throw new Error(`No box called ${p ? b : a} in "${claim}"`); let d, lx, ly;
    if (Math.abs(p.y - q.y) < 1) { const s = q.x > p.x ? 1 : -1, x1 = p.x + (s * W) / 2, x2 = q.x - s * (W / 2 + 3); if (Math.abs(q.x - p.x) > CW * 1.5) { const up = Math.min(p.y - p.h / 2, q.y - q.h / 2) - 13; d = `M${p.x} ${p.y - p.h / 2}V${up}H${q.x}V${q.y - q.h / 2 - 3}`; lx = (p.x + q.x) / 2; ly = up; } else { d = `M${x1} ${p.y}H${x2}`; lx = (x1 + x2) / 2; ly = p.y - 9; } }
    else if (Math.abs(p.x - q.x) < 1) { const s = q.y > p.y ? 1 : -1, y1 = p.y + (s * p.h) / 2, y2 = q.y - s * (q.h / 2 + 3); if (Math.abs(q.y - p.y) > RH * 1.5) { const out = p.x + W / 2 + 15; d = `M${p.x + W / 2} ${p.y}H${out}V${q.y}H${q.x + W / 2 + 3}`; lx = out; ly = (p.y + q.y) / 2; } else { d = `M${p.x} ${y1}V${y2}`; lx = p.x; ly = (y1 + y2) / 2 + 4; } }
    else { const sx = q.x > p.x ? 1 : -1, sy = q.y > p.y ? 1 : -1; d = `M${p.x + (sx * W) / 2} ${p.y}H${q.x}V${q.y - sy * (q.h / 2 + 3)}`; lx = q.x; ly = (p.y + q.y - sy * (q.h / 2)) / 2 + 4; }
    const lw = label.length * 5.7 + 8; return [`<path d="${d}" fill="none" stroke="#8c1236" stroke-width="1.300" ${dash ? 'stroke-dasharray="4 4"' : ''} marker-end="url(#tip)"/>`, label ? `<rect x="${lx - lw / 2}" y="${ly - 10}" width="${lw}" height="14" rx="4" fill="#fff"/><text x="${lx}" y="${ly + 1}" text-anchor="middle" font-size="11" fill="#7a0f30">${safe(label)}</text>` : ''];
  };
  const group = ([c, r, cs, rs, label]) => `<rect x="${PAD + c * CW - 5}" y="${PAD + r * RH - 8}" width="${cs * CW - CW + W + 26}" height="${rs * RH - 8}" rx="14" fill="#fdf6f7" stroke="#f3dde1"/><text x="${PAD + c * CW + 7}" y="${PAD + r * RH + 7}" font-size="11" fill="#8c1236" font-weight="600">${safe(label)}</text>`;
  const A = arrows.map(arrow); return figure(claim, w, h, groups.map(group).join('') + A.map(a => a[0]).join('') + Object.values(N).map(box).join('') + A.map(a => a[1]).join(''));
}
/** Messages between people and programs, in order from top to bottom. steps: [[from, to, 'message', 'dash']] or ['note', 'text']. */
export function talk(claim, who, steps) {
  const gap = Math.max(170, Math.min(230, 940 / who.length)), x = i => 90 + i * gap, w = x(who.length - 1) + 90; let y = 78; const out = [];
  for (const s of steps) {
    if (s[0] === 'note') { out.push(`<rect x="14" y="${y - 13}" width="${w - 28}" height="21" rx="6" fill="#fff8ea"/><text x="26" y="${y + 1.5}" font-size="11.500" fill="#7a5200">${safe(s[1])}</text>`); y += 32; continue; }
    const a = x(who.findIndex(z => z.startsWith(s[0]))), b = x(who.findIndex(z => z.startsWith(s[1]))), l = lines(s[2], Math.floor((Math.abs(b - a) || gap) / 5.8));
    if (a === b) { out.push(`<path d="M${a} ${y}h34v18h-30" fill="none" stroke="#8c1236" stroke-width="1.300" marker-end="url(#tip)"/>${l.map((t, i) => `<text x="${a + 42}" y="${y + 6 + i * 13}" font-size="11.500" fill="#1c1014">${safe(t)}</text>`).join('')}`); y += 48 + (l.length - 1) * 13; continue; }
    y += (l.length - 1) * 13; out.push(words((a + b) / 2, y - 6 - (l.length - 1) * 14.5, l, 11.5, 'fill="#1c1014"') + `<path d="M${a} ${y}H${b - Math.sign(b - a) * 4}" stroke="#8c1236" stroke-width="1.300" fill="none" ${s[3] ? 'stroke-dasharray="4 4"' : ''} marker-end="url(#tip)"/>`); y += 34;
  }
  return figure(claim, w, y, who.map((n, i) => `<path d="M${x(i)} 44V${y - 14}" stroke="#eadde0"/><rect x="${x(i) - 72}" y="12" width="144" height="34" rx="9" ${i === 1 ? LOOK.key : LOOK['']}/>${words(x(i), 33, [n], 13, `font-weight="600" fill="${i === 1 ? '#fff' : '#1c1014'}"`)}`).join('') + out.join(''));
}
/** Put a drawing in a frame with the claim it makes. */
const figure = (claim, w, h, body) => `<figure><div class="pan"><svg viewBox="0 0 ${Math.round(w)} ${Math.round(h)}" style="min-width:${Math.min(Math.round(w * .8), 800)}px;max-width:${Math.round(w * 1.12)}px" role="img" aria-label="${safe(claim)}"><defs><linearGradient id="ember" x1="0" y1="0" x2="1" y2=".6"><stop offset="0" stop-color="#560a2b"/><stop offset=".55" stop-color="#9c1433"/><stop offset="1" stop-color="#cf3f1b"/></linearGradient><marker id="tip" viewBox="0 0 8 8" refX="6.500" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 .8L7 4 0 7.200z" fill="#8c1236"/></marker></defs>${body}</svg></div><figcaption>${safe(claim)}</figcaption></figure>`;
