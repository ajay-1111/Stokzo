/* Stokzo's own drawings. They use the theme colours, so they follow Ember, Orchid and Graphite. */
const G1 = 'var(--g1)', G2 = 'var(--g2)', G3 = 'var(--g3)', G4 = 'var(--g4)', PALE = 'var(--line2)';
let artNo = 0;
const at = (x, y, s, k = 1) => `<g transform="translate(${x} ${y})${k === 1 ? '' : ` scale(${k})`}">${s}</g>`;
const box = (x, y, w, h, f, r = 0, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" ${more}/>`;
const drawing = (w, h, s, cls = '') => `<svg class="art ${cls}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${s}</svg>`;
const blend = (id, stops, dir = 'x2="1" y2="1"') => `<linearGradient id="${id}" ${dir.includes('x1') ? '' : 'x1="0" y1="0" '}${dir}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
const DOWN = 'x2="0" y2="1"';

/* Every item stands on 0,0. */
const goods = {
  wine: (c = G2) => `<path d="M-3 -72h6v18c0 6 7 8 7 17v35a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2v-35c0-9 7-11 7-17z" fill="${c}"/>${box(-3.6, -73, 7.2, 13, G4, 1)}${box(-10, -32, 20, 17, '#fff')}<path d="M-6 -26h12M-6 -21h7" stroke="${G3}" stroke-width="1.6"/><path d="M-6.5 -36v-4" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`,
  ale: (c = G3) => `<path d="M-2.6 -55h5.2v14c0 5 5.4 6 5.4 13v26a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2v-26c0-7 5.4-8 5.4-13z" fill="${c}"/>${box(-3.4, -58, 6.8, 5, G1, 1)}${box(-8, -25, 16, 13, '#fff')}<circle cy="-18.5" r="3.4" fill="${G4}"/>`,
  crisps: (c = G2) => `<path d="M-16 -42l4 3 4-3 4 3 4-3 4 3 4-3 4 3 4-3v42l-4-3-4 3-4-3-4 3-4-3-4 3-4-3-4 3z" fill="${c}"/><circle cy="-22" r="9.5" fill="${G4}"/><path d="M-5 -20l5-6 5 6z" fill="${c}"/>`,
  ice: () => `<path d="M-19 0v-32l9-9h20l9 9v32z" fill="#fff" stroke="${G1}" stroke-opacity=".28"/><path d="M-7 -41l-4-7h22l-4 7z" fill="${G3}"/>${[[-14, -13, 6], [-2, -14, -8], [8, -12, 10], [-9, -26, -10], [3, -27, 8]].map(([x, y, r]) => `<rect x="${x}" y="${y}" width="10" height="10" rx="2" fill="${PALE}" stroke="${G2}" stroke-opacity=".35" transform="rotate(${r} ${x + 5} ${y + 5})"/>`).join('')}`,
  can: (c = G3) => `${box(-8, -28, 16, 28, c, 3)}${box(-6, -31, 12, 4, PALE, 1)}<path d="M-8 -10l16-9v7l-16 9z" fill="${G4}"/>`,
};

/** The shop from the street. With `stock`, its shelves can be sold from; `lit` turns the lights on. */
function shopArt({ stock = null, lit = true, name = 'stokzo' } = {}) {
  const id = `a${++artNo}`, W = [62, 400];
  const label = (y, x, w, p, i) => `<text x="${x + 9}" y="${y + 15.5}" class="ticket">${p.short} £${(p.price / 100).toFixed(2)}</text><text x="${x + w - 9}" y="${y + 15.5}" text-anchor="end" class="ticket left" data-left="${i}">${p.stock} left</text>`;
  const row = (kind, n, x, gap, y, i) => Array.from({ length: n }, (_, k) => at(x + k * gap, y, `<g class="unit" data-unit="${i}">${goods[kind]()}</g>`)).join('');
  const zone = (i, x, y, w, h, inner) => stock ? `<g class="sellable" data-demo="${i}" role="button" tabindex="0" aria-label="Sell one ${stock[i].name}">${box(x, y, w, h, 'transparent')}${inner}</g>` : inner;
  const strip = (y, h = 21) => box(W[0], y, W[1] - W[0], h, '#fff') + box(W[0], y + h, W[1] - W[0], 2, G1, 0, 'opacity=".25"');
  const flaps = Array.from({ length: 12 }, (_, i) => `<path d="M${58 + i * 40.4} 138h40.4l${(i - 5) * 1.6} 36v12a5 5 0 0 1-5 5h-${31.5}a5 5 0 0 1-5-5v-12z" fill="${i % 2 ? '#fff' : G3}"/>`);
  const body = `<defs>${blend(`${id}w`, [[0, G1], [.7, G2], [1, G2]])}${blend(`${id}l`, [[0, G4, .75], [1, G4, .18]], DOWN)}${blend(`${id}s`, [[0, G4, .8], [1, G3, .08]], DOWN)}</defs>
    <circle cx="300" cy="214" r="212" fill="url(#${id}s)"/>
    ${box(0, 460, 600, 5, G1, 2, 'opacity=".85"')}
    ${box(40, 62, 520, 398, `url(#${id}w)`)}${box(28, 48, 544, 18, G1, 3)}${box(48, 66, 504, 4, G4)}
    ${box(62, 80, 476, 48, G1, 4)}${name === 'stokzo' ? `<g transform="translate(228 95)">${box(0, 0, 28, 4.5, G4, 2)}${box(0, 7.5, 20, 4.5, G4, 2)}${box(0, 15, 12, 4.5, G4, 2)}</g><text x="268" y="113" class="sign">stokzo</text>` : `<text x="300" y="113" text-anchor="middle" class="sign" style="font-size:${Math.min(27, Math.round(820 / name.length))}px">${name}</text>`}
    ${box(W[0] - 6, 176, W[1] - W[0] + 12, 270, G1, 3)}${box(W[0], 182, W[1] - W[0], 258, '#fff')}${box(W[0], 182, W[1] - W[0], 258, `url(#${id}l)`)}
    ${strip(264)}${strip(346)}${strip(418)}
    ${zone(0, W[0], 192, 338, 92, row('wine', 9, 92, 35, 264, 0) + (stock ? label(264, W[0], 338, stock[0], 0) : ''))}
    ${zone(1, W[0], 286, 338, 81, row('ale', 12, 84, 26.8, 346, 1) + (stock ? label(346, W[0], 338, stock[1], 1) : ''))}
    ${zone(2, W[0], 369, 166, 70, row('ice', 3, 90, 46, 418, 2) + (stock ? label(418, W[0], 166, stock[2], 2) : ''))}
    ${zone(3, 232, 369, 168, 70, row('crisps', 4, 256, 38, 418, 3) + (stock ? label(418, 232, 168, stock[3], 3) : ''))}
    <path d="M${W[0]} 440l150-248h46l-150 248z" fill="#fff" opacity=".14" pointer-events="none"/>
    ${box(420, 176, 122, 284, G1, 3)}${box(428, 184, 106, 276, G2)}${box(438, 196, 86, 196, '#fff')}${box(438, 196, 86, 196, `url(#${id}l)`)}
    ${lit ? at(481, 392, `<circle cy="-92" r="17" fill="${G1}"/><path d="M-17 -96a17 17 0 0 1 34 0z" fill="${G3}"/><path d="M-32 0v-42a26 26 0 0 1 26-26h12a26 26 0 0 1 26 26v42z" fill="${G2}"/><path d="M-13 0v-52h26v52z" fill="#fff"/><path d="M-8 -34h16" stroke="${G3}" stroke-width="3"/>`) : ''}
    ${lit ? '' : box(W[0], 182, 338, 258, G1, 0, 'opacity=".8"') + box(438, 196, 86, 196, G1, 0, 'opacity=".8"')}
    <path d="M438 392l50-196h22l-50 196z" fill="#fff" opacity=".16"/><g class="swing"><path d="M466 206l15-10 15 10" fill="none" stroke="${G1}" stroke-width="1.5"/>${box(457, 206, 48, 24, lit ? G3 : G1, 4)}<text x="481" y="223" text-anchor="middle" class="open">${lit ? 'Open' : 'Closed'}</text></g>
    ${box(521, 306, 5, 44, G4, 2)}${box(438, 404, 86, 42, G1, 2, 'opacity=".45"')}
    ${flaps.join('')}${box(54, 134, 492, 6, G1, 2)}
    ${at(566, 460, `${[-14, 0, 14].map(x => at(x, -26, goods.ale(G1), .8)).join('')}${box(-26, -34, 52, 34, G4, 3)}<path d="M-26 -23h52M-26 -11h52" stroke="${G3}" stroke-width="2"/>`)}
    ${at(24, 460, `${box(-2, -62, 4, 38, G1, 1)}<circle cy="-72" r="20" fill="${G2}"/><circle cx="-6" cy="-78" r="3" fill="${G4}"/><circle cx="7" cy="-70" r="3" fill="${G4}"/><circle cx="-4" cy="-63" r="3" fill="${G4}"/><path d="M-15 -28h30l-4 28h-22z" fill="${G1}"/>${box(-17, -31, 34, 6, G3, 2)}`)}`;
  return `<svg class="art shop ${lit ? '' : 'dark'}" viewBox="0 0 600 466" ${stock ? 'role="group" aria-label="Sample shop window"' : 'aria-hidden="true"'}>${body}</svg>`;
}

/** The owner's view: the shop, held in one hand. */
function ownerArt() {
  const bars = [30, 44, 38, 58, 52, 74, 96];
  return drawing(440, 340, `<svg x="0" y="16" width="380" height="295" viewBox="0 0 600 466">${shopArt().replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>
    <ellipse cx="348" cy="322" rx="70" ry="7" fill="${G1}" opacity=".18"/><g class="lift">${box(284, 82, 128, 236, G1, 20)}${box(291, 89, 114, 222, '#fff', 14)}${box(332, 94, 32, 6, G1, 3)}
    <text x="303" y="130" class="sum">£</text>${box(317, 115, 58, 15, G2, 3)}${box(303, 138, 74, 5, PALE, 2)}
    ${bars.map((h, i) => `<rect class="grow" x="${303 + i * 13}" y="${256 - h}" width="9" height="${h}" rx="2" fill="${[G1, G1, G1, G2, G2, G3, G4][i]}"/>`).join('')}${box(303, 258, 90, 1.5, PALE)}
    ${box(303, 270, 90, 28, PALE, 6)}<circle cx="316" cy="284" r="6" fill="${G3}"/>${box(328, 277, 54, 5, G1, 2)}${box(328, 286, 36, 4, G2, 2, 'opacity=".5"')}</g>
    <g class="lift late">${box(330, 40, 106, 42, '#fff', 10, `stroke="${PALE}"`)}${at(348, 76, goods.wine(), .42)}${box(364, 52, 56, 6, G1, 3)}${box(364, 64, 38, 6, G4, 3)}</g>`, 'owner');
}

/** The employee's side of the counter. The wall clock shows the real time. */
function counterArt(now = new Date()) {
  const m = now.getMinutes() * 6, h = (now.getHours() % 12) * 30 + m / 12, id = `a${++artNo}`;
  const shelf = (y, list) => box(24, y, 246, 7, G1, 2) + list.map(([k, x, c]) => at(x, y, goods[k](c))).join('');
  return drawing(440, 340, `<defs>${blend(`${id}s`, [[0, G4, .75], [1, G3, .08]], DOWN)}${blend(`${id}c`, [[0, G1], [1, G2]])}</defs><circle cx="220" cy="172" r="164" fill="url(#${id}s)"/>
    ${shelf(116, [['wine', 44], ['wine', 70, G1], ['wine', 96], ['ale', 128], ['ale', 150], ['ale', 172], ['can', 200], ['can', 220, G2], ['can', 240]])}
    <circle cx="346" cy="74" r="40" fill="${G1}"/><circle cx="346" cy="74" r="34" fill="#fff"/>${Array.from({ length: 12 }, (_, i) => `<path d="M346 44v${i % 3 ? 3 : 6}" stroke="${G2}" stroke-width="2" transform="rotate(${i * 30} 346 74)"/>`).join('')}
    <path data-hand="h" d="M346 76v-17" stroke="${G1}" stroke-width="4" stroke-linecap="round" transform="rotate(${h} 346 74)"/><path data-hand="m" d="M346 76v-26" stroke="${G3}" stroke-width="2.5" stroke-linecap="round" transform="rotate(${m} 346 74)"/><circle cx="346" cy="74" r="3" fill="${G1}"/>
    ${box(28, 268, 384, 66, `url(#${id}c)`)}${[60, 180, 300].map(x => box(x, 288, 90, 34, '#fff', 4, 'opacity=".09"')).join('')}${box(14, 256, 412, 14, G1, 5)}${box(14, 256, 412, 3, G4, 1)}${box(0, 334, 440, 4, G1, 2, 'opacity=".85"')}
    ${box(126, 218, 148, 38, G1, 5)}${box(136, 228, 128, 18, G2, 3)}${box(188, 234, 24, 4, G4, 2)}${box(192, 200, 16, 20, G2)}${box(134, 128, 132, 78, G1, 9)}${box(141, 135, 118, 64, '#fff', 4)}
    ${box(149, 143, 44, 6, PALE, 3)}${box(149, 154, 34, 6, PALE, 3)}${box(149, 165, 40, 6, PALE, 3)}${box(149, 182, 102, 11, G3, 3)}${box(216, 143, 35, 30, G2, 4)}<text x="233.5" y="164" text-anchor="middle" class="sum" style="fill:#fff">£</text>
    ${at(84, 256, `${box(-19, -58, 38, 58, '#fff', 6, `stroke="${G1}" stroke-width="2"`)}${box(-13, -51, 26, 16, G2, 2)}${[-9, 0, 9].map(x => [-26, -18, -10].map(y => `<circle cx="${x}" cy="${y}" r="2.6" fill="${y === -10 && x === 9 ? G3 : PALE}"/>`).join('')).join('')}`)}
    ${at(322, 256, `${box(-20, -6, 40, 6, G1, 3)}<path d="M-5 -5l4-42h9l-4 42z" fill="${G2}"/><path d="M-20 -66h42a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6h-30z" fill="${G1}"/>`)}<path class="beam" d="M351 201l28 26v14z" fill="${G3}" opacity=".45"/>
    ${at(390, 256, goods.wine(), 1.15)}<path d="M383 224v11M386 224v11M389 224v11M393 224v11M396 224v11" stroke="${G1}" stroke-width="1.5"/>`, 'counter');
}

/* Small drawings, 96 by 72. */
const BITS = {
  till: `${box(16, 46, 64, 20, G1, 4)}${box(22, 52, 52, 8, G2, 2)}${box(43, 54.5, 10, 3, G4, 1)}${box(43, 38, 10, 9, G2)}${box(20, 6, 56, 34, G1, 5)}${box(24, 10, 48, 26, '#fff', 2)}${box(28, 15, 20, 3, PALE, 1)}${box(28, 21, 14, 3, PALE, 1)}${box(28, 28, 40, 5, G3, 1)}${box(54, 14, 14, 10, G4, 2)}`,
  van: `${box(6, 14, 54, 40, G2, 4)}<path d="M60 24h15l14 15v15h-29z" fill="${G3}"/><path d="M65 29h8l9 10h-17z" fill="#fff"/>${box(6, 40, 54, 4, G4)}${at(33, 38, goods.wine('#fff'), .28)}<circle cx="24" cy="56" r="8.5" fill="${G1}"/><circle cx="24" cy="56" r="3.5" fill="#fff"/><circle cx="73" cy="56" r="8.5" fill="${G1}"/><circle cx="73" cy="56" r="3.5" fill="#fff"/>`,
  count: `${box(20, 9, 44, 58, G2, 5)}${box(25, 16, 34, 46, '#fff', 2)}${box(32, 5, 20, 9, G1, 3)}<path d="M29 27l3 3 5-6M29 39l3 3 5-6" fill="none" stroke="${G3}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M42 28h12M42 40h12M31 51h22" stroke="${PALE}" stroke-width="3.4" stroke-linecap="round"/>${at(76, 67, goods.ale(), .8)}`,
  empty: `${box(8, 6, 4, 62, G1, 1)}${box(84, 6, 4, 62, G1, 1)}${box(8, 34, 80, 5, G2, 1)}${box(8, 62, 80, 5, G2, 1)}${at(22, 34, goods.can(), .9)}${at(72, 34, goods.can(G2), .9)}<path d="M39 17h16v17M39 17v17" fill="none" stroke="${G2}" stroke-width="1.6" stroke-dasharray="3 3"/>${at(24, 62, goods.can(G2), .75)}<circle cx="66" cy="50" r="9" fill="${G4}"/><path d="M66 45v5.5M66 54v.2" stroke="${G1}" stroke-width="2.6" stroke-linecap="round"/>`,
  basket: `<path d="M30 32l12-22M66 32l-12-22" stroke="${G1}" stroke-width="4" stroke-linecap="round"/><path d="M14 32h68l-8 32a4 4 0 0 1-4 3h-44a4 4 0 0 1-4-3z" fill="${G2}"/>${box(10, 29, 76, 8, G1, 4)}<path d="M34 44v15M48 44v15M62 44v15" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>`,
  moon: `<path d="M50 3a20 20 0 1 0 17 30a17 17 0 0 1-17-30z" fill="${G4}"/><path d="M70 6v8M66 10h8M80 24v6M77 27h6" stroke="${G4}" stroke-width="2" stroke-linecap="round"/>${box(20, 48, 56, 20, '#fff', 4)}${box(26, 54, 44, 8, PALE, 2)}${box(43, 56.5, 10, 3, G3, 1)}`,
  scan: `${box(10, 14, 60, 46, '#fff', 5, `stroke="${G1}" stroke-width="2"`)}<path d="M18 22v22M23 22v22M27 22v22M33 22v22M37 22v22M44 22v22M48 22v22M55 22v22M61 22v22" stroke="${G1}" stroke-width="2.4"/><path d="M14 42l44-26" stroke="#fff" stroke-width="6"/><path d="M16 36l36-21" stroke="${G3}" stroke-width="1.8" stroke-linecap="round"/><path d="M18 52h18" stroke="${PALE}" stroke-width="4" stroke-linecap="round"/>${box(54, 36, 36, 30, G3, 6)}<text x="72" y="58" text-anchor="middle" class="sum" style="fill:#fff">£</text>`,
  offline: `${box(6, 10, 50, 34, G1, 5)}${box(10, 14, 42, 26, '#fff', 2)}${box(15, 20, 22, 4, PALE, 2)}${box(15, 29, 32, 5, G3, 2)}${box(26, 44, 10, 8, G2)}${box(14, 51, 34, 5, G1, 2)}<path d="M56 32h10" stroke="${G2}" stroke-width="3.5"/>${box(64, 25, 9, 14, G2, 2)}<path d="M73 29h5M73 35h5" stroke="${G2}" stroke-width="2.6"/>${box(80, 22, 13, 20, G4, 3)}<path d="M84 29h5M84 35h5" stroke="${G1}" stroke-width="2.4"/>${box(60, 48, 24, 18, '#fff', 2, `stroke="${G1}" stroke-width="1.6"`)}<path d="M65 54h14M65 60h9" stroke="${G3}" stroke-width="2.4"/>`,
  drawer: `${box(12, 8, 72, 28, G1, 5)}${box(18, 14, 60, 16, G2, 3)}<path d="M18 30h60l8 26h-76z" fill="${G1}"/><path d="M23 34h50l5 15h-60z" fill="#fff"/><path d="M38 34l-3 15M55 34l3 15" stroke="${PALE}" stroke-width="2.4"/><circle cx="29" cy="43" r="4" fill="${G4}"/><circle cx="46.500" cy="42" r="4" fill="${G4}"/><circle cx="66" cy="43" r="4" fill="${G4}"/>${box(8, 55, 80, 11, G2, 3)}${box(42, 59, 12, 3.500, G4, 1)}`,
};
const bit = (k, cls = '') => drawing(96, 72, BITS[k], `bit ${cls}`);

export { shopArt, ownerArt, counterArt, bit };
