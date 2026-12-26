// Rules shared by the till (including offline) and the server, so both reach the same answer.

/** Total for a line, applying "n for £x" as many times as it fits. */
export function lineTotal(unit, qty, offerQty, offerPrice) {
  if (!offerQty || offerPrice == null) return unit * qty;
  return Math.floor(qty / offerQty) * offerPrice + (qty % offerQty) * unit;
}

/**
 * Price a whole basket. A deal is "any qty of these products for price"; a product may also have its own "n for £x".
 * lines: [{ productId, qty, price, offerQty, offerPrice }]. Returns [{ total, deal }]. The customer always gets the cheaper way.
 */
export function priceLines(lines, deals = []) {
  const plain = lines.map(l => ({ total: lineTotal(l.price, l.qty, l.offerQty, l.offerPrice), deal: null }));
  const left = lines.map(l => (l.productId ? l.qty : 0)), taken = lines.map(() => 0), names = lines.map(() => null);
  for (const d of deals) {
    const units = lines.flatMap((l, i) => (l.productId && d.productIds.includes(l.productId) ? Array.from({ length: left[i] }, () => i) : [])).sort((a, b) => lines[b].price - lines[a].price || a - b);
    for (let g = 0; (g + 1) * d.qty <= units.length; g++) {
      const group = units.slice(g * d.qty, (g + 1) * d.qty), full = group.reduce((s, i) => s + lines[i].price, 0);
      if (d.price >= full) break;
      let seen = 0, given = 0; // share the deal price fairly, so VAT and refunds stay right to the penny
      for (const i of group) { seen += lines[i].price; const upTo = Math.round((d.price * seen) / full); taken[i] += upTo - given; given = upTo; left[i]--; names[i] = d.name; }
    }
  }
  const withDeals = lines.map((l, i) => ({ total: l.productId ? taken[i] + lineTotal(l.price, left[i], l.offerQty, l.offerPrice) : plain[i].total, deal: names[i] }));
  const sum = x => x.reduce((s, l) => s + l.total, 0);
  return sum(withDeals) < sum(plain) ? withDeals : plain;
}

/** VAT already inside a VAT-inclusive price. */
export const vatInside = (total, rate) => Math.round((total * rate) / (100 + rate));

/** Is this a real calendar date, as YYYY-MM-DD? */
export const isRealDate = d =>
  /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/**
 * Is a customer with this date of birth old enough today? Dates are YYYY-MM-DD.
 * rule comes from config age.rules: { minimum, neverBornFrom, neverFrom }. The last two mean "nobody born on or after this date, ever, once the law starts".
 */
export function oldEnough(rule, dob, today) {
  if (!rule?.minimum) return true;
  if (!isRealDate(dob) || dob > today) return false;
  if (rule.neverBornFrom && today >= rule.neverFrom && dob >= rule.neverBornFrom) return false;
  return today >= `${Number(dob.slice(0, 4)) + rule.minimum}${dob.slice(4)}`;
}

/** Is "HH:MM" inside licensed hours? Handles hours that run past midnight. */
export function withinHours(from, to, now) {
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** EAN-8, UPC-A, EAN-13 and GTIN-14 check digit. */
export function validBarcode(code) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Pull the product number out of a GS1 QR code or DataMatrix; plain barcodes pass through. */
export function normaliseScan(raw) {
  const s = String(raw).trim().replace(/^\][A-Za-z]\d/, '').replace(/^\u001d/, '');
  const gtin = s.match(/^https?:\/\/[^?#]*\/01\/(\d{8,14})(?:[/?#]|$)/)?.[1] ?? s.match(/^(?:\(01\)|01)(\d{14})(?=\D|\d{2})/)?.[1];
  if (!gtin) return s;
  const p = gtin.padStart(14, '0');
  return p.startsWith('0') ? p.slice(1) : p;
}

/** The forms one product number can be stored in (UPC-A is EAN-13 with a leading zero). */
export function barcodeForms(code) {
  const f = new Set([code]);
  if (/^\d{12}$/.test(code)) f.add('0' + code);
  if (/^0\d{12}$/.test(code)) f.add(code.slice(1));
  if (/^0\d{13}$/.test(code)) { f.add(code.slice(1)); if (code[1] === '0') f.add(code.slice(2)); } // GTIN-14 for a single item
  if (/^00000\d{8}$/.test(code)) f.add(code.slice(5));
  return [...f];
}

/** Pounds and pence for a weight, from a price for one kilogram. */
export const weighTotal = (perKilo, grams) => Math.round((perKilo * grams) / 1000);
/** A number of items, or a weight in kilograms for things sold by weight. */
export const amountText = (n, soldBy) => (soldBy === 'weight' ? `${Number((n / 1000).toFixed(3))} kg` : String(n));
/**
 * Read the price or weight inside a label printed by a shop scale. `kinds` comes from config till.scaleLabels.
 * Returns { plu, pence } or { plu, grams }, or null when it is an ordinary barcode.
 */
export function scaleLabel(code, kinds) {
  if (!/^\d{13}$/.test(code) || !validBarcode(code)) return null;
  const k = kinds.find(x => code.startsWith(x.starts)); if (!k) return null;
  const value = Number(code.slice(...k.value)); return value > 0 ? { plu: `PLU${Number(code.slice(...k.item))}`, [k.means]: value } : null;
}
/** Share money off across some totals, so every line keeps its fair part and nothing is lost to rounding. Returns how much comes off each, how much in all, and the points that takes. */
export function spendPoints(totals, points, worth) {
  const sum = totals.reduce((t, x) => t + x, 0), pence = Math.max(0, Math.min(points * worth, sum)); let seen = 0, given = 0;
  return { pence, points: Math.ceil(pence / worth), offs: totals.map(x => { seen += x; const upTo = sum ? Math.round((pence * seen) / sum) : 0, off = upTo - given; given = upTo; return off; }) };
}
/** How many deposits one item carries today: none before the start date, or for a kind of container that has none. */
export const depositFor = (rule, p, today) => (today >= rule.from && rule.containers.includes(p.container) ? p.containers ?? 1 : 0);
/**
 * The lower price that should bring in the most before the date. A cheaper price sells faster: `elasticity` 2.5 means 10% off sells about 25% to 30% more.
 * Returns { price, cut, sells, takes, without }, or null when it should all sell at the full price anyway.
 */
export function rescuePrice({ price, floor, qty, days, perDay }, { cuts, elasticity, roundTo }) {
  const at = x => Math.min(qty, Math.max(perDay, 0.2) * days * (price / x) ** elasticity), without = Math.round(at(price) * price); if (at(price) >= qty) return null;
  const all = cuts.map(c => Math.max(roundTo, Math.round((price * (100 - c)) / 100 / roundTo) * roundTo)).filter(x => x < price && x >= floor).map(x => ({ price: x, cut: Math.round((1 - x / price) * 100), sells: Math.round(at(x)), takes: Math.round(at(x) * x), without }));
  const best = all.sort((a, b) => b.takes - a.takes || b.price - a.price)[0]; return best && best.takes > without ? best : null;
}
