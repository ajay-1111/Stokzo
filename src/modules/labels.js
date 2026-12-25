// Draws shelf labels: the name, a big price, any offer, and the barcode.
import { config } from '../shared/Config.js';
import { gbp } from '../shared/Money.js';
import { multibuyBanned } from './stock.js';
import { pdfPages, pdfText } from './pdf.js';

/** The black and white pattern for each digit of a shop barcode (EAN), left side. The right side is the same turned inside out. */
const LEFT = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
/** Which left digits are drawn mirrored, which is how the first of 13 digits is stored. */
const MIRROR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
/** Black for white and white for black. */
const flip = p => [...p].map(b => (b === '1' ? '0' : '1')).join('');
/** The bars of an 8, 12 or 13 digit barcode as ones and noughts, or null when it is some other kind. */
export function eanBars(code) {
  const c = /^\d{12}$/.test(code ?? '') ? `0${code}` : code; if (!/^(\d{8}|\d{13})$/.test(c ?? '')) return null;
  const short = c.length === 8, left = short ? c.slice(0, 4) : c.slice(1, 7), right = short ? c.slice(4) : c.slice(7), how = short ? 'LLLL' : MIRROR[c[0]];
  return `101${[...left].map((d, i) => (how[i] === 'L' ? LEFT[d] : [...flip(LEFT[d])].reverse().join(''))).join('')}01010${[...right].map(d => flip(LEFT[d])).join('')}101`;
}
/** Split a name over at most two lines. */
function twoLines(name, fits) {
  if (name.length <= fits) return [name];
  const cut = name.lastIndexOf(' ', fits), at = cut > fits / 3 ? cut : fits, rest = name.slice(at).trim();
  return [name.slice(0, at), rest.length > fits ? `${rest.slice(0, fits - 3)}...` : rest];
}
/** A4 sheets of labels. `start` skips labels already peeled off the first sheet. Sizes come from config, in millimetres. */
export function labelSheet(products, { shop, start = 1 }) {
  const s = config.printing.labels, mm = 72 / 25.4, each = s.columns * s.rows, pages = [];
  products.forEach((p, i) => {
    const n = i + start - 1, page = Math.floor(n / each), spot = n % each, w = s.width * mm, h = s.height * mm;
    const x = (s.left + (spot % s.columns) * (s.width + s.gapX)) * mm, top = 842 - (s.top + Math.floor(spot / s.columns) * (s.height + s.gapY)) * mm, pad = 3 * mm;
    let c = ''; twoLines(p.name, Math.floor((w - 2 * pad) / 4.9)).forEach((t, k) => { c += `BT /R 9 Tf ${(x + pad).toFixed(1)} ${(top - pad - 8 - k * 11).toFixed(1)} Td (${pdfText(t)}) Tj ET\n`; });
    const low = top - h + pad; c += `BT /B 26 Tf ${(x + pad).toFixed(1)} ${(low + (p.offer_qty || p.sold_by === 'weight' ? 13 : 4)).toFixed(1)} Td (${pdfText(gbp(p.price))}) Tj ET\n`;
    if (p.offer_qty && !multibuyBanned(shop, p)) c += `BT /B 9 Tf ${(x + pad).toFixed(1)} ${low.toFixed(1)} Td (${pdfText(`${p.offer_qty} for ${gbp(p.offer_price)}`)}) Tj ET\n`;
    if (p.sold_by === 'weight') c += `BT /B 9 Tf ${(x + pad).toFixed(1)} ${low.toFixed(1)} Td (for 1 kg) Tj ET\n`;
    const bars = eanBars(p.code), wide = 0.75; if (bars) {
      const from = x + w - pad - bars.length * wide; for (const m of bars.matchAll(/1+/g)) c += `${(from + m.index * wide).toFixed(2)} ${(low + 8).toFixed(1)} ${(m[0].length * wide).toFixed(2)} 22 re f\n`;
      c += `BT /R 7 Tf ${from.toFixed(1)} ${low.toFixed(1)} Td (${pdfText(p.code)}) Tj ET\n`;
    }
    pages[page] = (pages[page] ?? '') + c;
  });
  return pdfPages(pages);
}
