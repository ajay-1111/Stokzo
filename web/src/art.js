/* Stokzo's own drawings. They have their own bright colours on purpose, so they stand apart from the app's gradient. */
const C = { ink: '#2d2a4a', violet: '#6f5be0', plum: '#4b3aa8', lilac: '#d8d1ff', mist: '#efecff', sky: '#58b7f0', ice: '#d6eefc', teal: '#17a79b', mint: '#c5efe6', sun: '#ffc83d', peach: '#ffd9c2', pink: '#ff8fb8', rose: '#ffd9e6', wood: '#dc9f63', bark: '#b97a43', grey: '#dfe3ef', steel: '#aab2c8', white: '#fff', leaf: '#4fb477' };
const SKIN = ['#f6c9a4', '#c98a5e', '#8a573a', '#e3aa80'], HAIR = ['#2b2233', '#5a3524', '#8a5a34', '#d8d9e4'];
let artNo = 0;
/** Put a drawing somewhere, at a size. */
const at = (x, y, s, k = 1, turn = 0) => `<g transform="translate(${x} ${y})${turn ? ` rotate(${turn})` : ''}${k === 1 ? '' : Array.isArray(k) ? ` scale(${k})` : ` scale(${k})`}">${s}</g>`;
const box = (x, y, w, h, f, r = 0, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" ${more}/>`;
const dot = (x, y, r, f, more = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${more}/>`;
const line = (d, c, w = 2, more = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const shape = (d, f, more = '') => `<path d="${d}" fill="${f}" ${more}/>`;
const shade = (d, o = .1) => shape(d, C.ink, `opacity="${o}"`);
const drawing = (w, h, s, cls = '') => `<svg class="art ${cls}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${s}</svg>`;

/* ---------- Goods. Each stands on 0,0. ---------- */
const goods = {
  wine: (c = C.plum, l = C.sun) => shape('M-3 -72h6v18c0 6 7 8 7 17v35a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2v-35c0-9 7-11 7-17z', c) + box(-3.6, -73, 7.2, 13, l, 1) + box(-10, -32, 20, 17, C.white) + line('M-6 -26h12M-6 -21h7', c, 1.6) + line('M-6.500 -36v-5', C.white, 1.6, 'opacity=".55"'),
  ale: (c = C.bark, l = C.sun) => shape('M-2.6 -55h5.2v14c0 5 5.4 6 5.4 13v26a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2v-26c0-7 5.4-8 5.4-13z', c) + box(-3.4, -58, 6.8, 5, l, 1) + box(-8, -25, 16, 13, C.white) + dot(0, -18.5, 3.4, l) + line('M-4.800 -29v-3', C.white, 1.4, 'opacity=".55"'),
  can: (c = C.teal, l = C.white) => box(-8, -29, 16, 29, c, 3) + box(-6.5, -31, 13, 3, C.steel, 1) + shape('M-8 -10l16-9v7l-16 9z', l) + box(-5.5, -26, 2, 20, C.white, 1, 'opacity=".4"'),
  crisps: (c = C.pink, l = C.white) => shape('M-16 -42l4 3 4-3 4 3 4-3 4 3 4-3 4 3 4-3v42l-4-3-4 3-4-3-4 3-4-3-4 3-4-3-4 3z', c) + dot(0, -22, 9.5, l) + shape('M-5 -20a6 5 0 0 1 11 -1c-2 4-9 5-11 1z', C.sun),
  ice: () => shape('M-19 0v-32l9-9h20l9 9v32z', '#f4fbff', `stroke="${C.sky}" stroke-width="1.4"`) + shape('M-7 -41l-4-7h22l-4 7z', C.sky) + [[-14, -13, 6], [-2, -14, -8], [8, -12, 10], [-9, -26, -10], [3, -27, 8]].map(([x, y, r]) => `<rect x="${x}" y="${y}" width="10" height="10" rx="2" fill="${C.ice}" stroke="${C.sky}" stroke-opacity=".7" transform="rotate(${r} ${x + 5} ${y + 5})"/>`).join(''),
  milk: () => shape('M-9 0v-30l5-8h8l5 8v30z', C.white, `stroke="${C.steel}" stroke-width="1"`) + box(-9, -22, 18, 11, C.sky) + box(-4, -43, 8, 6, C.sky, 1),
  spirit: (c = '#e0a03c', l = C.white) => shape('M-4 -62h8v12c0 3 8 4 8 10v37a3 3 0 0 1-3 3h-18a3 3 0 0 1-3-3v-37c0-6 8-7 8-10z', C.ice, `stroke="${C.steel}" stroke-width="1"`) + shape('M-11 -32h22v28a2 2 0 0 1-2 2h-18a2 2 0 0 1-2-2z', c) + box(-5, -67, 10, 9, C.ink, 2) + box(-8, -26, 16, 15, l, 1) + line('M-4 -20h8M-4 -16h5', C.steel, 1.6),
  plain: () => box(-13, -38, 26, 38, C.steel, 2) + box(-13, -38, 26, 9, '#939cb6', 2) + line('M-7 -19h14M-7 -13h9', C.white, 2, 'opacity=".7"'),
  tub: () => shape('M-15 -26h30l-3 26h-24z', C.leaf) + box(-17, -31, 34, 7, C.white, 3, `stroke="${C.steel}" stroke-width="1"`) + dot(0, -12, 6, C.white, 'opacity=".85"'),
  carton: (w = 44, h = 34, c = C.wood) => box(-w / 2, -h, w, h, c, 2) + box(-5, -h, 10, h, '#f0c794') + shade(`M${w / 2 - 9} ${-h}h7a2 2 0 0 1 2 2v${h - 4}a2 2 0 0 1-2 2h-7z`, .09) + line(`M${-w / 2 + 6} -7h9`, C.bark, 2),
};
/** A row of goods on a shelf. */
const lineup = (y, list) => list.map(([k, x, ...c]) => at(x, y, goods[k](...c))).join('');

/* ---------- People ---------- */
/** One person standing on 0,0, about 212 tall. Arms are [elbow x, elbow y, hand x, hand y]. */
function person({ skin = 0, hair = 0, style = 'short', top = C.teal, short = false, pants = C.ink, shoes = C.white, apron = '', L = [-34, -118, -24, -92], R = [34, -118, 24, -92], legs = [[-10, -50, -11, -6], [10, -50, 11, -6]], look = 0, beard = false, legsOn = true, behind = '', front = '', mouth = 1 }) {
  const s = SKIN[skin], h = HAIR[hair], e = look * 3.2;
  const arm = (sx, [ex, ey, hx, hy]) => {
    const S = [sx, -147], p = (a, b, t) => a + (b - a) * t, t = .42, q = [p(S[0], ex, t), p(S[1], ey, t)], r = [p(ex, hx, t), p(ey, hy, t)], m = [p(q[0], r[0], t), p(q[1], r[1], t)], all = `M${S}Q${ex} ${ey} ${hx} ${hy}`;
    return short ? line(all, s, 11.5) + dot(hx, hy, 7, s) + line(`M${S}Q${q} ${m}`, top, 17, 'stroke-linecap="butt"') + dot(S[0], S[1], 8.4, top)
      : dot(hx, hy, 7.2, s) + line(`M${S}Q${ex} ${ey} ${p(ex, hx, .86)} ${p(ey, hy, .86)}`, top, 15.5);
  };
  const back = { bob: shape('M-20 -157c-5-32-1-55 20-55s25 23 20 55c-4 4-10 4-13 2h-14c-3 2-9 2-13-2z', h), bun: dot(0, -215, 10, h), curly: [[-15, -196], [-13, -207], [0, -212], [13, -207], [16, -196], [-17, -184], [17, -184]].map(([x, y]) => dot(x, y, 9.5, h)).join(''), tail: shape('M8 -206c18-2 22 14 18 34-1 7-5 10-7 6 2-12 0-24-9-28z', h), scarf: shape('M-21 -152c-6-36-3-60 21-60s27 24 21 60c-10 6-32 6-42 0z', h) }[style] ?? '';
  const fringe = { short: shape('M-16.500 -184c-4-19 5-28 17-28 15 0 20 11 16 28-2-6-3-10-6-13-8 3-16 2-22-2-3 4-4 9-5 15z', h), bob: shape('M-16 -186c0-16 6-21 17-21s16 7 15 21c-8-2-14-6-18-12-3 7-8 11-14 12z', h), bun: shape('M-16 -184c-3-17 5-25 16-25s19 8 16 25c-2-8-7-14-16-14s-14 6-16 14z', h), curly: [[-9, -203], [0, -206], [9, -203]].map(([x, y]) => dot(x, y, 7, h)).join(''), tail: shape('M-16 -186c-2-16 5-23 17-23s17 8 15 22c-9-1-16-5-20-11-3 6-7 10-12 12z', h), cap: shape('M-17 -192c-1-14 6-21 17-21s18 7 17 21z', top) + box(look < 0 ? -28 : look > 0 ? -2 : -17, -194, look ? 30 : 34, 5, top, 2.5) + shade(`M-17 -194h34v3h-34z`, .16), scarf: shape('M-17 -180c-3-20 4-28 17-28s20 8 17 28c-2-10-7-16-17-16s-15 6-17 16z', h) }[style] ?? '';
  const leg = ([kx, ky, fx, fy], x) => line(`M${x} -92Q${kx} ${ky} ${fx} ${fy}`, pants, 17.5, 'stroke-linecap="butt"') + shape(`M${fx - 9} ${fy - 3}h18v4c${look < 0 ? '0 5 0 5 0 5h-26c0-5 4-7 8-9' : '4 2 8 4 8 9h-26v-9'}z`, shoes, `stroke="${C.ink}" stroke-opacity=".25"`);
  return `${behind}${back}${legsOn ? leg(legs[0], -9.5) + leg(legs[1], 9.5) + box(-19, -100, 38, 17, pants, 6) : ''}
    ${shape('M-26 -143c0-9 8-14 17-14h18c9 0 17 5 17 14l-5 51h-42z', top)}${shade('M10 -157c9 0 16 5 16 14l-5 51h-10c5-20 4-45-1-65z', .08)}
    ${shape('M-6.500 -172h13v14c0 5-13 5-13 0z', s)}${shade('M-6.500 -168c4 5 9 5 13 0v5c-4 4-9 4-13 0z', .14)}
    ${apron ? line('M-11 -140l4-17M11 -140l-4-17', apron, 3.5) + shape('M-12.500 -141h25v19l9 6v44c0 3-2 5-5 5h-33c-3 0-5-2-5-5v-44l9-6z', apron) + box(-9, -104, 18, 13, C.white, 2, 'opacity=".28"') : ''}
    ${dot(-15.5, -183, 4, s)}${dot(15.5, -183, 4, s)}${shape('M-15.500 -193c0-15 31-15 31 0v9c0 12-8 20-15.500 20s-15.500-8-15.500-20z', s)}
    ${beard ? shape('M-15.500 -184c0 14 8 21 15.500 21s15.500-7 15.500-21c-3 6-6 7-9 5.500-4-2-9-2-13 0-3 1.500-6 .5-9-5.500z', h) : ''}
    ${dot(-8 + e, -177, 3, C.pink, 'opacity=".35"')}${dot(8 + e, -177, 3, C.pink, 'opacity=".35"')}${dot(-5.8 + e, -184.500, 1.8, C.ink)}${dot(5.8 + e, -184.500, 1.8, C.ink)}
    ${line(`M${-8.5 + e} -190q2.500 -2 5 -.500M${3.5 + e} -190.500q2.500 -1.500 5 .500`, h === HAIR[3] ? C.steel : h, 1.5)}${line(`M${e * 1.3} -182l${look < 0 ? -1.6 : 1.6} 4h${look < 0 ? 1.4 : -1.4}`, C.ink, 1, 'opacity=".4"')}${line(mouth ? `M${-4 + e} -173.500q4 4 8 0` : `M${-3 + e} -172.500h6`, beard ? C.white : C.ink, 1.6)}
    ${fringe}${front}${arm(-19, L)}${arm(19, R)}`;
}
const CAST = {
  owner: { skin: 1, hair: 0, style: 'bob', top: C.sun, pants: C.ink, shoes: C.pink },
  cashier: { skin: 0, hair: 1, style: 'bun', top: '#b9d9f7', short: true, apron: C.teal, pants: C.ink },
  driver: { skin: 2, hair: 0, style: 'cap', top: C.sky, short: true, pants: C.ink, shoes: C.sun },
  shopper: { skin: 3, hair: 2, style: 'tail', top: C.pink, pants: C.plum },
  regular: { skin: 0, hair: 3, style: 'short', beard: true, top: C.leaf, pants: '#7a5a8a', shoes: C.bark },
  stocker: { skin: 2, hair: 0, style: 'curly', top: C.violet, short: true, apron: C.sun, pants: C.ink },
};
/** Somebody from the cast, with anything about them changed. */
const who = (x, y, name, more = {}, k = 1) => at(x, y, person({ ...CAST[name], ...more }), k);

/* ---------- Things ---------- */
const bag = (x, y, c = C.sun) => at(x, y, line('M-8 0v-5a8 8 0 0 1 16 0v5', C.ink, 2.2) + shape('M-15 0h30l3 36h-36z', c) + shape('M-15 0h30l.600 7h-31.200z', C.white, 'opacity=".35"') + goods.crisps(C.pink).replace(/^/, '<g transform="translate(-1 32) scale(.44)">') + '</g>');
const plant = (x, y, k = 1) => at(x, y, ['-8 -44', '9 -48', '0 -60', '-16 -30', '17 -32'].map((p, i) => line(`M0 -22Q${[-4, 4, 0, -8, 8][i]} -36 ${p}`, C.leaf, 3) + at(...p.split(' ').map(Number), shape('M0 6c-8-4-8-14 0-20 8 6 8 16 0 20z', i % 2 ? C.leaf : '#74cf98'), 1, [-24, 22, 0, -58, 58][i])).join('') + shape('M-15 -24h30l-4 24h-22z', C.pink) + box(-17, -27, 34, 6, '#e86f9d', 2), k);
const tree = (x, y, k = 1) => at(x, y, line('M0 0v-110M0 -62l18-20M0 -76l-16-16', C.bark, 8) + dot(-24, -118, 32, '#7ed3a0') + dot(24, -122, 34, C.leaf) + dot(0, -152, 38, '#66c78c') + dot(-14, -160, 5, C.white, 'opacity=".35"') + dot(22, -134, 6, C.white, 'opacity=".3"'), k);
/** The till: screen, keys and drawer. */
const till = (x, y, k = 1) => at(x, y, box(-58, -30, 116, 30, C.ink, 5) + box(-50, -22, 100, 14, C.plum, 3) + box(-10, -17, 20, 4, C.sun, 2) + box(-8, -44, 16, 16, C.steel) + box(-52, -112, 104, 72, C.ink, 8) + box(-46, -106, 92, 60, C.white, 4) + box(-40, -100, 24, 16, C.mint, 3) + box(-13, -100, 24, 16, C.rose, 3) + box(-40, -81, 24, 16, C.ice, 3) + box(-13, -81, 24, 16, C.lilac, 3) + box(-40, -61, 51, 9, C.teal, 3) + box(16, -100, 25, 48, C.mist, 3) + line('M20 -92h16M20 -84h11M20 -76h14', C.steel, 2.4) + box(20, -65, 17, 7, C.violet, 2), k);
/** A hand-held card reader. */
const reader = (x, y, k = 1) => at(x, y, box(-14, -44, 28, 44, C.ink, 5) + box(-10, -40, 20, 13, C.mint, 2) + [-7, 0, 7].map(a => [-21, -14, -7].map(b => dot(a, b, 2.1, b === -7 && a === 7 ? C.teal : C.steel)).join('')).join(''), k);
const scanner = (x, y, k = 1, turn = 0) => at(x, y, shape('M-5 0l5-32h13l-6 32c-1 5-11 5-12 0z', C.ink) + shape('M-20 -48h38a8 8 0 0 1 8 8v5a7 7 0 0 1-7 7h-29z', C.violet) + shape('M-20 -48h7l-3 20h-14z', C.ink) + box(4, -43, 12, 4, C.white, 2, 'opacity=".5"'), k, turn);
/** Light from a scanner. */
const beam = (x, y, d) => shape(`M${x} ${y}${d}`, '#ff3d6e', 'opacity=".4" class="beam"');
const basket = (x, y, k = 1) => at(x, y, line('M-20 -30l10-22h20l10 22', C.ink, 4) + goods.milk().replace(/^/, '<g transform="translate(-13 -14)">') + '</g>' + at(4, -16, goods.wine(C.leaf), .62) + at(18, -14, goods.can(C.pink), .8) + shape('M-34 -32h68l-7 32h-54z', C.sky) + box(-37, -36, 74, 8, '#2f93d1', 4) + line('M-17 -22l2 14M0 -22v14M17 -22l-2 14', C.white, 3, 'opacity=".6"'), k);
/** A clock face. */
const clock = (x, y, r, now) => { const m = now.getMinutes() * 6, h = (now.getHours() % 12) * 30 + m / 12; return at(x, y, dot(0, 0, 40, C.ink) + dot(0, 0, 34, C.white) + Array.from({ length: 12 }, (_, i) => `<path d="M0 -30v${i % 3 ? 3 : 6}" stroke="${C.steel}" stroke-width="2.400" transform="rotate(${i * 30})"/>`).join('') + `<path data-hand="h" d="M0 2v-17" stroke="${C.ink}" stroke-width="4.500" stroke-linecap="round" transform="rotate(${h})"/><path data-hand="m" d="M0 2v-26" stroke="${C.violet}" stroke-width="3" stroke-linecap="round" transform="rotate(${m})"/>` + dot(0, 0, 3.5, C.sun), r / 40); };
/** The delivery van, facing left with its back doors open. 250 wide. */
const van = (x, y, k = 1) => at(x, y, shade('M-6 -2h262v6h-262z', .12) + shape('M8 -44c0-12 4-18 12-22l22-44c4-8 9-11 18-11h34v103h-86z', C.white) + shape('M88 -136h150a10 10 0 0 1 10 10v108h-160z', C.white) + shape('M88 -136h150a10 10 0 0 1 10 10v6h-160z', C.grey) + shape('M34 -70l17-34c2-4 5-6 10-6h19v40z', C.ice) + shape('M52 -70l16-40h9l-16 40z', C.white, 'opacity=".7"') + shape('M8 -44h240v26h-240z', C.teal) + shape('M88 -44h160v-12h-160z', C.sun) + box(100, -118, 92, 54, C.mist, 6) + at(126, -68, goods.wine(C.violet), .6) + at(145, -68, goods.ale(C.bark), .7) + at(165, -68, goods.can(C.teal), .95) + line('M84 -112v92', C.grey, 2) + box(66, -60, 12, 4, C.steel, 2) + box(4, -44, 10, 12, C.sun, 3) + box(0, -24, 30, 9, C.ink, 4) + box(204, -118, 44, 74, C.ink, 3) + at(226, -46, goods.carton(34, 26)) + at(224, -72, goods.carton(26, 20, '#e8b27a')) + [58, 200].map(w => dot(w, -16, 22, C.ink) + dot(w, -16, 11, C.grey) + dot(w, -16, 4, C.steel)).join(''), k);

/* ---------- The store ---------- */
function storeBody({ stock = null, lit = true, name = 'stokzo' } = {}) {
  const id = `a${++artNo}`, W = [62, 400], pick = (list, i) => list[i % list.length];
  const label = (y, x, w, p, i) => `<text x="${x + 9}" y="${y + 16}" class="ticket">${p.short}${w > 200 ? ` £${(p.price / 100).toFixed(2)}` : ''}</text><text x="${x + w - 9}" y="${y + 16}" text-anchor="end" class="ticket" data-left="${i}">${p.stock} left</text>`;
  const row = (n, x, gap, y, i, draw) => Array.from({ length: n }, (_, k) => at(x + k * gap, y, `<g class="unit" data-unit="${i}">${draw(k)}</g>`)).join('');
  const zone = (i, x, y, w, h, inner) => stock ? `<g class="sellable" data-demo="${i}" role="button" tabindex="0" aria-label="Sell one ${stock[i].name}">${box(x, y, w, h, 'transparent')}${inner}</g>` : inner;
  const strip = y => box(W[0], y, 338, 22, C.white) + box(W[0], y + 22, 338, 3, C.wood);
  const sign = name === 'stokzo' ? `${box(222, 95, 30, 5, C.sun, 2)}${box(222, 103, 21, 5, C.pink, 2)}${box(222, 111, 13, 5, C.teal, 2)}<text x="262" y="115" class="sign">stokzo</text>` : `<text x="300" y="115" text-anchor="middle" class="sign" style="font-size:${Math.min(29, Math.round(840 / name.length))}px">${name}</text>`;
  return `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff6da"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
    ${box(40, 62, 520, 398, C.violet)}${shade('M540 62h20v398h-20z', .12)}${[210, 250, 290, 330, 370, 410].map((y, i) => box(i % 2 ? 43 : 547, y, 11, 5, C.white, 1, 'opacity=".18"')).join('')}${box(28, 46, 544, 20, C.plum, 4)}${box(28, 62, 544, 4, C.ink, 0, 'opacity=".18"')}
    ${box(62, 78, 476, 52, C.ink, 6)}${sign}
    ${box(W[0] - 8, 174, 354, 274, C.white, 5)}${box(W[0], 182, 338, 258, lit ? `url(#${id})` : C.ink)}
    ${[130, 231, 332].map(x => line(`M${x} 182v8`, C.ink, 2) + shape(`M${x - 9} 198a9 9 0 0 1 18 0z`, lit ? C.sun : C.steel)).join('')}
    ${strip(264)}${strip(346)}${strip(418)}
    ${zone(0, W[0], 192, 338, 94, row(9, 92, 35, 264, 0, k => goods.wine(pick(['#8e3b8a', C.leaf, C.plum], k), pick([C.sun, C.white, C.pink], k))) + (stock ? label(264, W[0], 338, stock[0], 0) : ''))}
    ${zone(1, W[0], 288, 338, 80, row(12, 84, 26.8, 346, 1, k => goods.ale(pick([C.bark, C.teal, '#c96b3b'], k), pick([C.sun, C.pink, C.sky], k))) + (stock ? label(346, W[0], 338, stock[1], 1) : ''))}
    ${zone(2, W[0], 371, 166, 69, row(3, 90, 46, 418, 2, () => goods.ice()) + (stock ? label(418, W[0], 166, stock[2], 2) : ''))}
    ${zone(3, 232, 371, 168, 69, row(4, 256, 38, 418, 3, k => goods.crisps(pick([C.pink, C.sky, C.leaf, C.sun], k), k === 3 ? C.white : undefined)) + (stock ? label(418, 232, 168, stock[3], 3) : ''))}
    ${lit ? '' : box(W[0], 182, 338, 258, C.ink, 0, 'opacity=".74"')}${shape(`M${W[0]} 440l150-258h34l-150 258z`, C.white, 'opacity=".16" pointer-events="none"')}
    ${box(420, 174, 124, 286, C.white, 5)}${box(428, 182, 108, 278, C.teal, 2)}${box(439, 196, 86, 190, lit ? `url(#${id})` : C.ink)}${lit ? at(482, 386, box(-43, -44, 86, 5, C.wood) + box(-43, -90, 86, 5, C.wood) + lineup(-44, [['can', -30, C.pink], ['can', -12, C.sky], ['milk', 8], ['can', 28, C.leaf]]) + lineup(-90, [['ale', -28, C.leaf], ['ale', -10], ['can', 10, C.violet], ['can', 29, C.sun, C.pink]]) + lineup(0, [['crisps', -24, C.sun], ['crisps', 14, C.sky]])) : ''}
    ${shape('M439 386l58-190h20l-58 190z', C.white, 'opacity=".22"')}${box(439, 400, 86, 42, '#0f8a80', 3)}${box(529, 300, 5, 48, C.sun, 2)}
    <g class="swing">${line('M466 208l15-11 15 11', C.ink, 1.8)}${box(452, 208, 58, 27, lit ? C.pink : C.steel, 5)}<text x="481" y="226.500" text-anchor="middle" class="open">${lit ? 'Open' : 'Closed'}</text></g>
    ${shade('M58 184h486v10h-486z', .14)}${Array.from({ length: 12 }, (_, i) => shape(`M${58 + i * 40.4} 138h40.4l${(i - 5) * 1.6} 36v12a6 6 0 0 1-6 6h-29.500a6 6 0 0 1-6-6v-12z`, i % 2 ? C.white : C.sun)).join('')}${box(54, 132, 492, 8, C.plum, 3)}
    ${box(30, 456, 540, 8, C.grey, 2)}`;
}
/** The owner outside their own shop. The lights are on when somebody is clocked in. */
const storeArt = o => `<svg class="art shop" viewBox="20 30 700 444" aria-hidden="true">${tree(672, 462, .95)}${storeBody(o)}${plant(48, 462, 1.15)}${box(20, 462, 700, 6, C.grey, 3)}${who(622, 462, 'owner', { look: -1, L: [596 - 622 - 18, -112, -12, -112], R: [40, -116, 16, -104], front: at(2, -104, box(-17, -24, 34, 44, C.ink, 4, 'transform="rotate(-6)"') + box(-14, -21, 28, 37, C.mint, 2, 'transform="rotate(-6)"') + box(-9, 0, 5, 9, C.violet) + box(-2, -7, 5, 16, C.teal) + box(5, -13, 5, 22, C.pink)) }, 1.12)}</svg>`;

/** The home page: a whole street, with a shop window that can be sold from. */
function streetArt(stock) {
  const far = [[0, 150, 90], [84, 210, 70], [150, 170, 110], [846, 190, 84], [926, 240, 74], [996, 165, 130]].map(([x, h, w], i) => box(x, 424 - h, w, h, i % 2 ? '#e3defa' : '#ece9fd', 4) + Array.from({ length: Math.floor(h / 42) }, (_, r) => [.25, .62].map(f => box(x + w * f - 6, 424 - h + 18 + r * 38, 13, 17, C.white, 2)).join('')).join('')).join('');
  const cloud = (x, y, k) => at(x, y, shape('M0 0a16 16 0 0 1 4-31 24 24 0 0 1 45-6 19 19 0 0 1 29 16 11 11 0 0 1-2 21z', C.white), k);
  return `<svg class="art street" viewBox="0 0 1120 470" role="group" aria-label="Sample shop on a street">${far}${cloud(196, 92, 1.1)}${cloud(880, 118, 1.25)}${cloud(60, 180, .8)}
    ${tree(1068, 426, 1.12)}${box(0, 424, 1120, 46, '#d9deec')}${box(0, 424, 1120, 5, C.white)}${Array.from({ length: 12 }, (_, i) => box(20 + i * 98, 448, 46, 4, C.white, 2, 'opacity=".75"')).join('')}
    ${at(306, 10, storeBody({ stock }), .9)}${van(-34, 432)}
    ${who(262, 436, 'driver', { look: 1, L: [-20, -108, 22, -102], R: [46, -120, 38, -92], legs: [[-14, -50, -18, -6], [16, -50, 14, -6]] })}${at(300, 436, line('M-14 -112l10 104h40', C.ink, 4) + at(18, -10, goods.carton(48, 34)) + at(16, -44, goods.carton(42, 30, '#e8b27a')) + at(18, -74, goods.carton(34, 24)) + dot(-3, -4, 7, C.ink) + dot(-3, -4, 2.5, C.grey))}
    ${who(842, 436, 'cashier', { look: 1, L: [-36, -118, -20, -96], R: [44, -146, 46, -186] })}${plant(792, 434, 1)}
    ${who(958, 438, 'shopper', { look: -1, L: [-36, -120, -44, -132], R: [30, -116, 30, -88], legs: [[-20, -52, -24, -6], [12, -46, 20, -8]], behind: bag(31, -84) })}</svg>`;
}

/** The billing counter: a customer pays while the assistant scans. The wall clock shows the real time. */
function counterArt(now = new Date()) {
  const board = y => box(150, y, 330, 8, C.wood, 2) + box(150, y + 8, 330, 3, C.bark, 1);
  return drawing(560, 380, `${box(126, 18, 406, 330, C.mist, 22)}
    ${board(116)}${lineup(116, [['wine', 170, '#8e3b8a'], ['wine', 194, C.leaf, C.white], ['wine', 218, C.plum], ['ale', 330], ['ale', 351, C.teal, C.pink], ['ale', 372, '#c96b3b', C.sky]])}${clock(448, 66, 30, now)}
    ${board(196)}${lineup(196, [['can', 168, C.pink], ['can', 188, C.sky], ['can', 208, C.sun, C.violet]])}
    ${who(290, 372, 'cashier', { look: -1, legsOn: false, L: [-46, -112, -46, -132], R: [40, -106, 6, -108], front: '' }, 1.08)}
    ${at(240, 256, at(0, 0, goods.milk(), 1.05))}${scanner(292, 270, .82)}${beam(270, 238, 'l-24 -20v26z')}
    ${box(142, 268, 390, 14, C.wood, 5)}${box(142, 268, 390, 4, '#f0c794', 2)}${box(152, 282, 370, 84, C.white)}${box(152, 282, 370, 10, C.ink, 0, 'opacity=".07"')}${[C.teal, C.sun, C.pink, C.violet, C.sky].map((c, i) => box(164 + i * 71, 302, 60, 52, c, 6, 'opacity=".9"') + at(194 + i * 71, 350, [goods.ale(C.white, C.ink), goods.can(C.violet), goods.milk(), goods.crisps(C.sun), goods.wine(C.white, C.sun)][i], .72)).join('')}
    ${till(420, 268, .98)}${reader(176, 268, .8)}${at(334, 268, goods.wine(C.leaf), .85)}
    ${box(30, 364, 510, 7, C.grey, 3)}
    ${who(78, 366, 'regular', { look: 1, L: [-34, -112, -30, -84], R: [48, -122, 72, -120], legs: [[-11, -50, -12, -6], [12, -50, 13, -6]] }, 1.12)}${basket(44, 322, .82)}${at(160, 232, box(-11, -8, 24, 15, C.violet, 3, 'transform="rotate(-14)"') + box(-8, -4, 7, 5, C.sun, 1, 'transform="rotate(-14)"'))}`, 'counter');
}

/** The owner going through the shop's reports. */
function ownerArt() {
  const bars = [34, 52, 44, 66, 58, 84, 104];
  return drawing(560, 380, `${box(196, 22, 344, 284, C.ink, 16)}${box(206, 32, 324, 264, C.white, 9)}
    ${box(222, 48, 70, 9, C.ink, 4)}${box(222, 63, 44, 6, C.grey, 3)}${[C.pink, C.sun, C.teal].map((c, i) => dot(490 + i * 13, 52, 4, c)).join('')}
    ${box(222, 82, 178, 132, C.mist, 8)}${line('M234 200h154', C.lilac, 2)}${bars.map((h, i) => `<rect class="grow" x="${238 + i * 22}" y="${199 - h}" width="14" height="${h}" rx="3" fill="${[C.sky, C.violet, C.sky, C.violet, C.sky, C.violet, C.pink][i]}"/>`).join('')}
    ${at(464, 146, `<circle r="34" fill="none" stroke="${C.mint}" stroke-width="17"/><circle r="34" fill="none" stroke="${C.teal}" stroke-width="17" stroke-dasharray="118 214" transform="rotate(-90)"/><circle r="34" fill="none" stroke="${C.sun}" stroke-width="17" stroke-dasharray="52 214" transform="rotate(108)"/>`)}
    ${[['wine', C.leaf, .9, .78, C.teal], ['can', C.pink, .95, .5, C.violet], ['crisps', C.sky, .56, .22, C.sun]].map(([k, c, s, f, col], i) => at(222 + i * 102, 230, box(0, 0, 92, 50, i === 2 ? '#fff4d6' : C.mist, 7) + at(17, 42, goods[k](c), k === 'wine' ? .48 : s * .85) + box(34, 14, 46, 6, C.white, 3) + box(34, 14, 46 * f, 6, col, 3) + box(34, 28, 28, 5, C.steel, 2, 'opacity=".7"'))).join('')}
    ${line('M300 306l-22 60M436 306l22 60', C.steel, 7)}${box(30, 364, 510, 7, C.grey, 3)}
    ${who(112, 366, 'owner', { look: 1, L: [-44, -114, -16, -106], R: [54, -146, 92, -168], front: at(-8, -108, box(-16, -20, 30, 38, C.ink, 4, 'transform="rotate(8)"') + box(-13, -17, 24, 32, C.ice, 2, 'transform="rotate(8)"')) }, 1.28)}
    ${plant(510, 366, 1.1)}<g class="lift">${box(396, 2, 150, 44, C.white, 11, `stroke="${C.grey}" stroke-width="1.500"`)}${dot(418, 24, 12, C.mint)}${line('M412 24l4 4 8-8', C.teal, 3)}${box(438, 13, 84, 7, C.ink, 3)}${box(438, 27, 56, 6, C.steel, 3)}</g>`, 'owner');
}

/* ---------- Four moments in a day, 280 by 190 ---------- */
const rack = (x, y) => at(x, y, [-150, -100, -50, 0].map(b => box(0, b - 6, 128, 6, C.steel, 1)).join('') + box(0, -158, 6, 158, C.ink, 2) + box(122, -158, 6, 158, C.ink, 2));
const MOMENTS = {
  delivery: `${van(-6, 176, .82)}${who(232, 178, 'driver', { look: -1, L: [-38, -108, -14, -104], R: [38, -108, 14, -104], front: at(0, -92, goods.carton(54, 42)) }, .76)}`,
  scan: `${box(0, 146, 280, 12, C.wood, 3)}${box(10, 158, 260, 32, C.white)}<g>${who(92, 226, 'stocker', { look: 1, legsOn: false, L: [-34, -106, -10, -96], R: [46, -106, 44, -118] }, .82)}</g>${box(0, 146, 280, 12, C.wood, 3)}${box(10, 158, 260, 32, C.white)}${scanner(126, 146, .74)}${beam(107, 116, 'l-34 -14v26z')}${at(54, 146, goods.can(C.pink), 1.05)}${till(212, 146, .82)}`,
  stock: `${rack(20, 178)}${lineup(172, [['carton', 48], ['carton', 100, 40, 30, '#e8b27a']])}${lineup(122, [['can', 38, C.pink], ['can', 56, C.sky], ['can', 74, C.teal], ['can', 134, C.sun, C.violet]])}${line('M92 116v-20h28v20', C.steel, 1.8, 'stroke-dasharray="4 4"')}${at(38, 72, goods.milk(), .98)}${at(60, 72, goods.milk(), .98)}${at(92, 72, goods.crisps(C.leaf), .95)}${at(128, 72, goods.crisps(C.pink), .95)}${who(214, 178, 'stocker', { look: -1, L: [-40, -108, -14, -108], R: [38, -112, 8, -100], front: at(-6, -104, box(-17, -24, 34, 44, C.bark, 3) + box(-13, -19, 26, 36, C.white, 1) + box(-7, -27, 14, 7, C.steel, 2) + line('M-9 -11l2 2 4-4M-9 0l2 2 4-4', C.teal, 2) + line('M2 -10h7M2 1h7M-9 10h18', C.steel, 2)) }, .8)}`,
  close: `${box(26, 22, 84, 74, C.ink, 6)}${shape('M74 34a19 19 0 1 0 17 28a16 16 0 0 1-17-28z', C.sun)}${dot(42, 38, 1.6, C.white)}${dot(98, 34, 1.6, C.white)}${dot(94, 82, 1.6, C.white)}${box(66, 22, 4, 74, C.white, 0, 'opacity=".14"')}${who(142, 228, 'owner', { look: 1, legsOn: false, L: [-36, -106, -12, -98], R: [40, -106, 34, -98] }, .84)}${box(0, 150, 280, 12, C.wood, 3)}${box(10, 162, 260, 28, C.white)}${at(56, 150, box(-38, -16, 76, 16, C.ink, 4) + [-24, -8, 8, 24].map((x, i) => box(x - 7, -24, 14, 12, [C.mint, C.sky, C.pink, C.sun][i], 2)).join(''))}${at(218, 150, shape('M-44 0h88l-7-7h-74z', C.steel) + box(-34, -58, 68, 52, C.ink, 5) + box(-29, -53, 58, 42, C.white, 2) + [14, 22, 18, 30].map((h, i) => box(-22 + i * 12, -15 - h, 8, h, [C.sky, C.violet, C.teal, C.pink][i], 1)).join(''))}`,
};
/** A picture for one part of the day. */
const moment = k => drawing(280, 190, MOMENTS[k], 'moment');

/* ---------- When something goes wrong, 200 by 150 ---------- */
const TROUBLES = {
  scan: `${who(62, 196, 'cashier', { look: 1, mouth: 0, legsOn: false, L: [-44, -128, -20, -168], R: [44, -108, 52, -118] }, .82)}${at(134, 104, box(-26, -36, 56, 44, C.white, 4, `stroke="${C.steel}" stroke-width="1.500"`) + line('M-18 -28v22M-13 -28v22M-7 -28v22M-3 -28v22M4 -28v22M9 -28v22M16 -28v22M21 -28v22', C.ink, 2.4) + line('M-24 -8l50-24', C.white, 6) + line('M-22 -9l46-22', C.pink, 2))}${dot(168, 44, 15, C.sun)}<text x="168" y="51" text-anchor="middle" class="sum" style="font-size:20px">?</text>${box(0, 142, 200, 8, C.wood, 2)}`,
  offline: `${till(74, 142, .95)}${at(150, 52, shape('M-26 14a13 13 0 0 1 3-25 20 20 0 0 1 37-5 16 16 0 0 1 14 30z', C.ice, `stroke="${C.sky}" stroke-width="2"`) + line('M-16 -20l34 36', C.pink, 5))}${[0, 1, 2].map(i => at(146 + i * 7, 128 - i * 6, box(-16, -28, 34, 40, C.white, 2, `stroke="${C.steel}" stroke-width="1.300"`) + line('M-9 -19h20M-9 -12h13', C.steel, 2) + box(-9, -2, 20, 6, [C.teal, C.violet, C.pink][i], 2))).join('')}${box(0, 142, 200, 8, C.wood, 2)}`,
  drawer: `${who(152, 217, 'regular', { look: -1, beard: false, style: 'curly', hair: 0, skin: 2, top: C.sky, legsOn: false, L: [-42, -118, -46, -112], R: [38, -112, 22, -98] }, .82)}${at(66, 142, box(-56, -52, 112, 30, C.ink, 6) + box(-46, -44, 92, 14, C.plum, 3) + shape('M-52 -24h104l8 24h-120z', C.steel) + shape('M-46 -21h92l5 15h-102z', C.white) + [-34, -12, 10, 32].map((x, i) => box(x - 8, -19, 18, 9, [C.mint, C.rose, C.ice, '#ffe9a8'][i], 1)).join('') + box(-60, -6, 120, 8, C.ink, 3))}${box(0, 142, 200, 8, C.wood, 2)}`,
};
/** A picture for something going wrong. */
const trouble = k => drawing(200, 150, TROUBLES[k], 'trouble');

/** Three of the people who use it. */
const teamArt = () => drawing(330, 226, `${who(66, 222, 'driver', { look: 1, L: [-38, -108, -14, -104], R: [38, -108, 14, -104], front: at(0, -92, goods.carton(54, 42)) }, .98)}${who(166, 222, 'owner', { L: [-44, -152, -46, -190], R: [36, -116, 24, -92] }, 1.02)}${who(264, 222, 'cashier', { look: -1, L: [-38, -112, -12, -104], R: [38, -112, 14, -104], front: at(0, -84, basket(0, 0, .74)) }, .98)}`, 'team');

/* ---------- Small pictures, 96 by 72 ---------- */
const BITS = {
  till: till(48, 68, .56) , van: van(3, 66, .36), basket: basket(48, 66, 1.05),
  count: box(14, 8, 44, 60, C.bark, 5) + box(19, 15, 34, 48, C.white, 2) + box(26, 4, 20, 9, C.steel, 3) + line('M24 26l3 3 5-6M24 38l3 3 5-6M24 50l3 3 5-6', C.teal, 2.5) + line('M37 27h11M37 39h11M37 51h11', C.grey, 3.4) + at(74, 68, goods.ale(C.leaf), .95),
  empty: box(6, 4, 4, 64, C.ink, 1) + box(86, 4, 4, 64, C.ink, 1) + box(6, 34, 84, 5, C.wood, 1) + box(6, 62, 84, 5, C.wood, 1) + at(20, 34, goods.can(C.sky), .85) + at(76, 34, goods.can(C.pink), .85) + line('M38 34v-19h19v19', C.steel, 1.8, 'stroke-dasharray="3 3.500"') + at(22, 62, goods.can(C.teal), .75) + dot(66, 50, 10, C.sun) + line('M66 45v5.500M66 54.500v.100', C.ink, 2.8),
};
/** A small picture by name. */
const bit = k => drawing(96, 72, BITS[k], 'bit');

/* ---------- More things ---------- */
const slip = (x, y, k = 1, turn = 0) => at(x, y, box(-22, -30, 44, 60, C.white, 3, `stroke="${C.steel}" stroke-width="1.400"`) + box(-22, -30, 44, 11, C.violet, 3) + line('M-14 -10h28M-14 -2h20M-14 6h24', C.grey, 3.4) + box(-14, 14, 28, 9, C.teal, 3), k, turn);
const coin = (x, y, k = 1) => at(x, y, dot(0, 0, 11, '#e9a91c') + dot(0, -1.500, 11, C.sun) + line('M3 -6a4 4 0 0 0 -6 3v6l-1.500 2h8M-5 -1h6', '#a86f00', 1.8), k);
const note = (x, y, c = C.teal, turn = 0) => at(x, y, box(-23, -13, 46, 26, c, 3) + box(-19, -9, 38, 18, C.white, 2, 'opacity=".3"') + dot(0, 0, 6, C.white, 'opacity=".8"'), 1, turn);
const printer = (x, y, k = 1) => at(x, y, box(-18, -66, 36, 34, C.white, 1, `stroke="${C.steel}" stroke-width="1.300"`) + line('M-11 -58h22M-11 -51h15M-11 -44h20', C.steel, 2) + box(-34, -38, 68, 38, C.ink, 7) + box(-26, -38, 52, 5, '#15132b', 2) + box(-26, -18, 34, 6, C.plum, 3) + dot(22, -15, 3.5, C.teal), k);
const shield = (x, y, k = 1) => at(x, y, shape('M0 -34c10 7 18 9 28 9 0 28-8 46-28 57-20-11-28-29-28-57 10 0 18-2 28-9z', C.teal) + shape('M0 -34c10 7 18 9 28 9 0 28-8 46-28 57z', '#0f8a80') + line('M-11 -1l8 9 15-17', C.white, 6), k);
const calendar = (x, y, k = 1, days = 9) => at(x, y, box(-40, -36, 80, 74, C.white, 7, `stroke="${C.grey}" stroke-width="1.500"`) + shape('M-40 -29a7 7 0 0 1 7-7h66a7 7 0 0 1 7 7v10h-80z', C.pink) + [-20, 20].map(a => box(a - 2, -42, 4, 12, C.ink, 2)).join('') + Array.from({ length: 12 }, (_, i) => box(-31 + (i % 4) * 17, -11 + Math.floor(i / 4) * 16, 11, 11, i < days ? [C.mint, C.ice, C.lilac][i % 3] : '#f0f2f8', 3)).join('') + line('M-29 -6l3 3 5-6', C.teal, 2.2), k);
/** A magnifying glass. */
const magnifier = (x, y, k = 1) => at(x, y, line('M13 13l16 16', C.ink, 8) + dot(0, 0, 20, C.ice, `stroke="${C.ink}" stroke-width="5"`) + line('M-9 -5a11 11 0 0 1 8-7', C.white, 3.5), k);
const idCard = (x, y, k = 1, turn = 0) => at(x, y, box(-34, -23, 68, 46, C.white, 6, `stroke="${C.steel}" stroke-width="1.400"`) + shape('M-34 -17a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v3h-68z', C.pink) + box(-28, -9, 22, 26, C.ice, 3) + dot(-17, 0, 5, SKIN[1]) + shape('M-26 17c0-13 18-13 18 0z', C.violet) + line('M1 -4h24M1 4h16M1 12h20', C.steel, 3), k, turn);
const phone = (x, y, k = 1, turn = 0) => at(x, y, box(-18, -34, 36, 68, C.ink, 7) + box(-15, -29, 30, 56, C.white, 3) + dot(0, -12, 9, C.mint) + line('M-4 -12l3 3 6-6', C.teal, 2.4) + line('M-8 5h16M-8 12h10', C.grey, 3), k, turn);
const chart = (x, y, k, hs, cols = [C.sky, C.violet, C.teal, C.sun, C.pink]) => at(x, y, hs.map((h, i) => `<rect class="grow" x="${i * 15}" y="${-h}" width="10" height="${h}" rx="2" fill="${cols[i % cols.length]}"/>`).join(''), k);
const spark = (x, y, c, k = 1) => at(x, y, shape('M0 -7c1 5 2 6 7 7-5 1-6 2-7 7-1-5-2-6-7-7 5-1 6-2 7-7z', c), k);
const tag = (x, y, t, c = C.sun) => dot(x, y, 14, c) + `<text x="${x}" y="${y + 6.5}" text-anchor="middle" class="sum" style="font-size:19px">${t}</text>`;
const floor = (w = 330, y = 184) => box(10, y, w - 20, 5, C.grey, 2.5);

/* ---------- One scene for the top of each screen, 330 by 192 ---------- */
const SCENES = {
  stock: () => `${floor()}${rack(16, 184)}${lineup(178, [['carton', 44], ['carton', 96, 42, 32, '#e8b27a']])}${lineup(128, [['can', 32, C.pink], ['can', 49, C.sky], ['can', 66, C.teal], ['can', 83, C.sun, C.violet], ['tub', 118]])}${at(34, 78, goods.milk(), .98)}${at(55, 78, goods.milk(), .98)}${at(84, 78, goods.crisps(C.leaf), .95)}${at(120, 78, goods.crisps(C.pink), .95)}
    ${who(200, 184, 'stocker', { look: -1, L: [-40, -108, -14, -108], R: [38, -112, 8, -100], front: at(-6, -104, box(-17, -24, 34, 44, C.bark, 3) + box(-13, -19, 26, 36, C.white, 1) + box(-7, -27, 14, 7, C.steel, 2) + line('M-9 -11l2 2 4-4M-9 0l2 2 4-4', C.teal, 2) + line('M2 -10h7M2 1h7M-9 10h18', C.steel, 2)) }, .84)}
    ${at(268, 184, goods.carton(58, 42))}${at(262, 142, goods.carton(44, 32, '#e8b27a'))}${lineup(110, [['wine', 252, C.leaf, C.sun]])}${lineup(110, [['spirit', 276]])}${plant(314, 184, .8)}`,
  reports: () => `${floor()}${box(126, 8, 190, 118, C.ink, 10)}${box(133, 15, 176, 104, C.white, 5)}${box(143, 24, 44, 6, C.ink, 3)}${line('M143 109h92', C.grey, 2)}${chart(145, 108, 1, [22, 36, 30, 50, 44, 68])}
    ${at(272, 66, `<circle r="20" fill="none" stroke="${C.mint}" stroke-width="11"/><circle r="20" fill="none" stroke="${C.violet}" stroke-width="11" stroke-dasharray="58 126" transform="rotate(-90)"/><circle r="20" fill="none" stroke="${C.sun}" stroke-width="11" stroke-dasharray="32 126" transform="rotate(76)"/>`)}${line('M252 102h40', C.grey, 4)}${line('M182 126l-10 58M260 126l10 58', C.steel, 5)}
    ${who(74, 184, 'owner', { look: 1, L: [-40, -112, -16, -100], R: [50, -138, 78, -154] }, .84)}${coin(212, 178, .9)}${coin(212, 171, .9)}${coin(212, 164, .9)}${coin(234, 178, .9)}${coin(234, 171, .9)}${plant(310, 184, .8)}`,
  match: () => `${floor()}${who(66, 184, 'cashier', { look: 1, L: [-40, -112, -20, -92], R: [44, -118, 52, -138], front: at(56, -122, goods.ale(C.leaf, C.pink), .95) }, .84)}${tag(134, 40, '?')}
    ${line('M146 92h42M178 82l11 10-11 10', C.violet, 4, 'stroke-dasharray="1 8"')}${line('M178 82l11 10-11 10', C.violet, 4)}
    ${box(202, 26, 112, 138, C.white, 10, `stroke="${C.grey}" stroke-width="1.500"`)}${box(212, 36, 92, 60, C.mist, 7)}${at(258, 92, goods.ale(C.leaf, C.pink), .92)}${line('M214 108h58', C.ink, 5)}${line('M214 120h34', C.grey, 5)}${line('M216 134v18M221 134v18M225 134v18M231 134v18M235 134v18M242 134v18M246 134v18M253 134v18M258 134v18', C.ink, 2.2)}${dot(292, 142, 13, C.teal)}${line('M286 142l4 4 8-9', C.white, 3)}`,
  team: () => `${floor()}${who(52, 184, 'driver', { look: 1, L: [-38, -112, -26, -88], R: [36, -114, 26, -88] }, .82)}${who(122, 184, 'owner', { look: 1, L: [-40, -112, -14, -106], R: [40, -114, 14, -104], front: at(0, -104, box(-17, -22, 34, 42, C.ink, 4) + box(-14, -19, 28, 36, C.ice, 2) + line('M-8 -10h16M-8 -2h11M-8 6h14', C.violet, 2.4)) }, .86)}${who(192, 184, 'cashier', { look: -1, L: [-38, -114, -26, -90], R: [42, -146, 42, -184] }, .82)}${calendar(280, 58, .92)}${slip(262, 144, .92, -7)}${coin(300, 176, 1)}${coin(300, 168, 1)}${coin(300, 160, 1)}`,
  setup: () => `${box(8, 150, 314, 11, C.wood, 4)}${line('M34 161v24M296 161v24', C.bark, 7)}${who(56, 226, 'driver', { look: 1, style: 'curly', top: C.violet, legsOn: false, L: [-36, -108, -14, -100], R: [44, -108, 48, -124] }, .84)}${box(8, 150, 314, 11, C.wood, 4)}
    ${line('M168 128q20 14 44 14M238 142q18 6 32-2', C.steel, 3)}${till(146, 150, .86)}${printer(232, 150, .82)}${reader(292, 150, 1)}${scanner(98, 128, .7, -12)}${[['M196 40a18 18 0 0 1 26 0'], ['M202 47a10 10 0 0 1 14 0']].map(([d]) => line(d, C.teal, 4)).join('')}${dot(209, 55, 3.4, C.teal)}${dot(292, 84, 12, C.mint)}${line('M286 84l4 4 8-8', C.teal, 3)}`,
  mine: () => `${floor()}${who(86, 184, 'stocker', { look: 1, L: [-40, -112, -12, -96], R: [46, -122, 60, -142], front: '' }, .86)}${slip(148, 48, .92, 8)}${at(0, 0, '')}${calendar(238, 70, 1.08, 8)}${clock(298, 128, 26, new Date(2026, 0, 1, 9, 0))}${coin(196, 178, 1)}${coin(196, 170, 1)}${coin(218, 178, 1)}${plant(258, 184, .8)}${spark(182, 24, C.sun, 1.1)}`,
  log: () => `${floor()}${box(148, 62, 74, 122, C.violet, 6)}${[70, 108, 146].map(y => box(155, y, 60, 32, C.plum, 4) + box(174, y + 12, 22, 5, C.sun, 2)).join('')}${box(152, 40, 60, 22, C.white, 2, `stroke="${C.steel}" stroke-width="1.300"`)}${box(158, 34, 26, 7, C.pink, 2)}${box(188, 34, 20, 7, C.teal, 2)}
    ${who(88, 184, 'regular', { look: 1, L: [-40, -112, -14, -104], R: [42, -112, 14, -102], front: at(0, -100, box(-18, -20, 36, 42, C.bark, 3) + box(-14, -15, 28, 34, C.white, 1) + line('M-8 -7h16M-8 0h16M-8 7h10', C.steel, 2.2)) }, .84)}${shield(274, 78, 1.12)}${at(270, 184, goods.carton(56, 38))}${line('M258 164h24', C.bark, 3)}`,
};
SCENES.van = () => `${floor()}${van(4, 184, .86)}${who(258, 184, 'driver', { look: -1, L: [-38, -108, -14, -104], R: [38, -108, 14, -104], front: at(0, -92, goods.carton(54, 42)) }, .84)}${at(306, 184, goods.carton(38, 28, '#e8b27a'))}`;
SCENES.wages = () => `${floor()}${who(104, 184, 'cashier', { look: 1, L: [-40, -112, -14, -98], R: [44, -124, 56, -142] }, .86)}${phone(160, 52, 1.05, 8)}${[0, 1, 2, 3, 4].map(i => coin(214, 178 - i * 7, 1)).join('')}${[0, 1, 2].map(i => coin(238, 178 - i * 7, 1)).join('')}${coin(262, 178, 1)}${note(232, 112, C.leaf, -10)}${plant(296, 184, .85)}${spark(196, 24, C.sun, 1.1)}${spark(270, 66, C.pink)}`;
SCENES.security = () => `${floor()}${who(92, 184, 'owner', { look: 1, L: [-40, -112, -14, -98], R: [44, -124, 56, -142] }, .86)}${phone(150, 52, 1.05, 8)}${shield(232, 92, 1.7)}${plant(296, 184, .85)}${spark(186, 26, C.sun, 1.1)}${spark(284, 52, C.pink)}`;
SCENES.receipt = () => `${floor()}${who(86, 184, 'shopper', { look: 1, L: [-40, -112, -12, -96], R: [46, -122, 60, -142] }, .86)}${till(196, 184, .95)}${slip(236, 48, .8, 6)}${plant(306, 184, .8)}`;
SCENES.shifts = () => `${floor()}${who(86, 184, 'driver', { look: 1, L: [-40, -112, -12, -96], R: [46, -122, 60, -142] }, .86)}${calendar(182, 82, 1.5, 6)}${clock(282, 60, 26, new Date(2026, 0, 1, 9, 0))}${plant(300, 184, .85)}`;
SCENES.hours = () => `${floor()}${who(86, 184, 'cashier', { look: 1, L: [-40, -112, -12, -96], R: [46, -122, 60, -142] }, .86)}${clock(214, 92, 50, new Date(2026, 0, 1, 10, 8))}${shield(292, 56, .8)}${plant(300, 184, .85)}`;
SCENES.money = () => `${floor()}${who(70, 184, 'owner', { look: 1, L: [-40, -112, -16, -98], R: [44, -124, 58, -140] }, .84)}${box(122, 18, 134, 96, C.white, 9, `stroke="${C.steel}" stroke-width="1.500"`)}${box(132, 28, 48, 6, C.ink, 3)}${line('M134 98C152 92 158 58 178 64s26 26 40 10 14-26 28-30', C.teal, 4)}${dot(246, 44, 6, C.pink)}${note(196, 142, C.leaf, -8)}${[0, 1, 2, 3, 4, 5].map(i => coin(238, 178 - i * 7, 1)).join('')}${[0, 1, 2].map(i => coin(262, 178 - i * 7, 1)).join('')}${coin(286, 178, 1)}${plant(308, 184, .8)}${spark(280, 34, C.sun, 1.1)}`;
SCENES.care = () => `${floor()}${box(14, 24, 74, 160, C.steel, 8)}${box(20, 32, 62, 144, C.ice, 5)}${[78, 126, 172].map(y => box(20, y, 62, 4, C.white)).join('')}${lineup(78, [['milk', 34], ['can', 52, C.pink], ['can', 68, C.sky]])}${lineup(126, [['can', 32, C.teal], ['can', 50, C.sun, C.violet], ['milk', 68]])}${lineup(172, [['tub', 36], ['tub', 64]])}${box(94, 50, 16, 62, C.white, 8, `stroke="${C.steel}" stroke-width="1.500"`)}${box(99, 78, 6, 26, C.pink, 3)}${dot(102, 104, 6, C.pink)}
    ${who(166, 184, 'stocker', { look: -1, L: [-40, -112, -14, -104], R: [42, -112, 14, -102], front: at(0, -100, box(-18, -22, 36, 44, C.bark, 3) + box(-14, -17, 28, 36, C.white, 1) + line('M-9 -9l2 2 4-4M-9 0l2 2 4-4M-9 9l2 2 4-4', C.teal, 2) + line('M1 -9h8M1 0h8M1 9h8', C.steel, 2)) }, .84)}${shield(256, 84, 1.4)}${at(258, 184, goods.carton(56, 38))}${plant(306, 184, .8)}${spark(218, 26, C.sun, 1.1)}`;
SCENES.helpers = () => `${floor()}${rack(16, 184)}${lineup(178, [['carton', 48], ['tub', 104]])}${lineup(128, [['can', 32, C.pink], ['can', 49, C.sky], ['can', 66, C.teal], ['crisps', 104, C.leaf]])}${at(40, 78, goods.milk(), .98)}${at(96, 78, goods.milk(), .98)}${magnifier(68, 50, 1.1)}
    ${who(196, 184, 'driver', { look: 1, L: [-40, -112, -16, -100], R: [46, -122, 62, -140] }, .84)}${slip(262, 36, .95, 6)}${dot(296, 116, 14, C.teal)}${line('M289 116l5 5 10-10', C.white, 3.4)}${at(276, 184, goods.carton(60, 42))}${spark(230, 22, C.sun, 1.1)}`;
SCENES.online = () => `${floor()}${phone(62, 34, 1.5, -6)}${basket(64, 108, .7)}${line('M118 92h34M142 82l11 10-11 10', C.violet, 4)}${who(206, 184, 'cashier', { look: -1, L: [-40, -112, -16, -100], R: [40, -112, 16, -100], front: at(0, -92, goods.carton(50, 40)) }, .84)}${bag(276, 146)}${bag(302, 146)}${dot(284, 60, 15, C.teal)}${line('M277 60l5 5 10-10', C.white, 3.6)}${spark(246, 26, C.sun, 1.1)}`;
SCENES.neighbours = () => `${floor()}${[[8, C.violet, C.sun], [226, C.teal, C.pink]].map(([x, a, b]) => box(x, 84, 96, 100, C.white, 4, `stroke="${C.steel}" stroke-width="1.500"`) + [0, 1, 2, 3].map(i => shape(`M${x - 4 + i * 26} 70h26v18a13 11 0 0 1-26 0z`, i % 2 ? C.white : a, `stroke="${C.steel}" stroke-width=".8"`)).join('') + box(x + 10, 112, 40, 40, C.ice, 3) + box(x + 60, 112, 26, 72, b, 3) + dot(x + 80, 150, 2.4, C.ink)).join('')}
    ${who(140, 184, 'owner', { look: 1, L: [-36, -112, -24, -90], R: [36, -118, 40, -100] }, .76)}${who(196, 184, 'driver', { look: -1, L: [-36, -118, -40, -100], R: [36, -112, 24, -90] }, .76)}${at(168, 118, goods.carton(34, 26, '#e8b27a'))}${spark(168, 22, C.sun, 1.2)}`;
SCENES.support = () => `${floor()}${box(196, 132, 124, 9, C.wood, 3)}${line('M210 141v43M306 141v43', C.bark, 6)}${who(258, 226, 'cashier', { look: -1, top: C.violet, legsOn: false, L: [-40, -108, -30, -92], R: [40, -108, 30, -92] }, .84)}${box(196, 132, 124, 9, C.wood, 3)}${line('M240 60a19 19 0 0 1 36 0', C.ink, 4)}${box(236, 60, 8, 14, C.teal, 4)}${box(272, 60, 8, 14, C.teal, 4)}${at(214, 132, box(-15, -24, 34, 22, C.ink, 3) + box(-12, -21, 28, 16, C.ice, 1) + box(-20, -3, 44, 4, C.steel, 2))}
    ${who(56, 184, 'regular', { look: 1, L: [-40, -112, -14, -100], R: [44, -122, 58, -136], front: '' }, .84)}${shape('M98 26h78a9 9 0 0 1 9 9v26a9 9 0 0 1-9 9h-56l-14 13v-13h-8a9 9 0 0 1-9-9v-26a9 9 0 0 1 9-9z', C.white, `stroke="${C.steel}" stroke-width="1.500"`)}${line('M104 42h64M104 54h42', C.violet, 4)}${shape('M128 92h52a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8h-6v11l-13-11h-33a8 8 0 0 1-8-8v-16a8 8 0 0 1 8-8z', C.teal)}${line('M144 108l6 6 13-13', C.white, 4)}${spark(196, 30, C.sun, 1.1)}`;
/** The picture at the top of an email, 600 by 210. Mail apps cannot show SVG, so these are saved as PNG files in public/email. */
const emailArt = (k, wall) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="210" viewBox="0 0 600 210">${box(0, 0, 600, 210, wall)}${at(135, 14, SCENES[k]())}</svg>`;
const scene = k => drawing(330, 192, SCENES[k](), 'top');

/* ---------- More small pictures, 96 by 72 ---------- */
Object.assign(BITS, {
  scanner: scanner(50, 66, 1.2) + beam(26, 20, 'l-22 -12v30z'), printer: printer(48, 68, .95), reader: reader(38, 68, 1.3) + line('M66 18a20 20 0 0 1 0 28M75 12a30 30 0 0 1 0 40', C.teal, 4), card: reader(32, 68, 1.2) + at(70, 34, box(-20, -13, 40, 27, C.violet, 4) + box(-20, -7, 40, 6, C.ink) + box(-14, 4, 10, 5, C.sun, 1), 1, -14),
  hours: clock(48, 37, 30, new Date(2026, 0, 1, 10, 8)), shield: shield(48, 37, .95), cash: note(42, 26, C.leaf, -8) + note(48, 36, C.teal, 6) + coin(28, 58, .95) + coin(50, 60, .95) + coin(72, 57, .95), id: idCard(48, 37, 1.15, -5), find: magnifier(42, 30, 1.15), phone: phone(48, 36, .96), slip: slip(40, 37, 1.02, -5) + coin(74, 58, 1.05), calendar: calendar(48, 38, .8), people: at(48, 74, at(-22, 0, person({ ...CAST.driver, legsOn: false }), .5) + at(22, 0, person({ ...CAST.cashier, legsOn: false }), .5) + at(0, 8, person({ ...CAST.owner, legsOn: false }), .56)).replace(/^/, `<g transform="translate(0 42)">`) + '</g>',
  refuse: at(44, 68, goods.wine(C.plum), .92) + `<circle cx="44" cy="37" r="29" fill="none" stroke="${C.pink}" stroke-width="6"/>` + line('M24 17l40 40', C.pink, 6), receipt: at(48, 36, shape('M-20 -32h40v62l-7-5-6 5-7-5-7 5-6-5-7 5z', C.white, `stroke="${C.steel}" stroke-width="1.500"`) + line('M-12 -21h24M-12 -12h16M-12 -3h20', C.steel, 3) + box(-12, 6, 24, 8, C.teal, 2)),
  chart: line('M12 64h72', C.steel, 3) + chart(16, 62, 1, [18, 30, 25, 44, 54]), done: box(8, 34, 80, 5, C.wood, 1) + box(8, 63, 80, 5, C.wood, 1) + lineup(34, [['can', 20, C.pink], ['can', 38, C.sky], ['can', 56, C.leaf], ['can', 74, C.violet]].map(([k, x, c]) => [k, x, c])) + at(24, 63, goods.can(C.teal), .78) + at(40, 63, goods.can(C.sun, C.violet), .78) + dot(70, 50, 15, C.teal) + line('M63 50l5 5 10-10', C.white, 3.6),
  sold: at(46, 184, person({ ...CAST.shopper, legsOn: false, L: [-34, -120, -26, -96], R: [38, -124, 30, -100] }), .84).replace(/^/, '<g transform="translate(-8 20) scale(.92)">') + '</g>' + bag(74, 32) + spark(12, 14, C.sun) + spark(88, 16, C.teal, .8), warning: shape('M44 10a5 5 0 0 1 8 0l32 50a5 5 0 0 1-4 8h-64a5 5 0 0 1-4-8z', C.sun) + line('M48 28v18M48 56v.200', C.ink, 6), park: at(40, 0, basket(0, 66, .92)) + dot(76, 22, 15, C.violet) + line('M71 16v12M81 16v12', C.white, 4),
});

/** A small picture for a product, chosen by its category. Tobacco and vapes always get a plain box. */
const KIND = [[/tobacco|cigar|vape|nicotine/i, 'plain'], [/wine|champagne|prosecco/i, 'wine'], [/spirit|whisk|gin|vodka|rum|liqueur/i, 'spirit'], [/beer|cider|lager|ale/i, 'ale'], [/soft|drink|juice|water|mixer/i, 'can'], [/snack|crisp|sweet|confection|choc/i, 'crisps'], [/house|clean/i, 'tub']];
const TINT = { wine: ['#8e3b8a', C.leaf, C.plum], ale: [C.bark, C.teal, '#c96b3b'], can: [C.sky, C.pink, C.teal, C.violet], crisps: [C.pink, C.sky, C.leaf, C.violet], spirit: ['#e0a03c', C.sky, '#c96b3b'] };
/** A picture of a product, chosen from its category and name. */
function goodsArt(category = '', name = '', id = 0) {
  const k = /plain/.test((KIND.find(([r]) => r.test(category)) ?? [])[1] ?? '') ? 'plain' : (/\bice\b/i.test(name) ? 'ice' : /\bmilk\b/i.test(name) ? 'milk' : (KIND.find(([r]) => r.test(category)) ?? [0, 'carton'])[1]);
  const c = TINT[k]?.[id % TINT[k].length], high = { wine: 73, spirit: 67, ale: 58, ice: 48, milk: 43, crisps: 42, plain: 38, can: 31, tub: 31, carton: 34 }[k];
  return `<svg class="art pic" viewBox="-24 -${high + 2} 48 ${high + 4}" aria-hidden="true">${c ? goods[k](c) : goods[k]()}</svg>`;
}

export { streetArt, storeArt, ownerArt, counterArt, teamArt, moment, trouble, bit, scene, goodsArt, emailArt };
