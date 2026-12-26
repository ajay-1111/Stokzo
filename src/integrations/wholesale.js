// A wholesaler's own system, when they have agreed to it: today's prices in, and orders out. docs/integrations.md has the format.
import { SafeHttp } from '../shared/SafeHttp.js';
import { readCsv } from '../../shared/csv.js';

/** Read a price list, from a spreadsheet file or JSON. Each row is { code, name, pack, price } with the price of one pack in pence. Rows that make no sense are left out and counted. */
export function readPrices(words) {
  let rows; const s = words.trim(); if (/^[[{]/.test(s)) { const j = JSON.parse(s); rows = (Array.isArray(j) ? j : j.prices ?? []).map(r => ({ code: r.code, name: r.name, pack: r.pack, price: r.price })); }
  else { const [heads = [], ...cells] = readCsv(s), at = (...names) => heads.findIndex(h => names.includes(h.toLowerCase().replace(/[^a-z]/g, ''))), c = at('barcode', 'code', 'ean', 'upc'), n = at('name', 'product', 'description', 'item'), p = at('pack', 'packsize', 'casesize', 'case', 'unitspercase'), m = at('price', 'caseprice', 'packprice', 'cost', 'costprice', 'wholesaleprice'); if (m < 0 || (c < 0 && n < 0)) throw new Error('The list needs a price column, and a barcode or name column'); rows = cells.map(r => ({ code: r[c], name: r[n], pack: p < 0 ? 1 : r[p], price: r[m] })); }
  const good = [], bad = []; for (const r of rows) { const pack = Number(String(r.pack ?? 1).replace(/[^\d]/g, '') || 1), price = Math.round(Number(String(r.price ?? '').replace(/[£,\s]/g, '')) * 100); if ((r.code || r.name) && Number.isInteger(pack) && pack > 0 && pack < 100000 && price > 0 && price < 10_000_000) good.push({ code: String(r.code ?? '').trim(), name: String(r.name ?? '').trim(), pack, price }); else bad.push(r); } return { good, bad: bad.length };
}
/** Fetch today's prices. */
export async function fetchPrices(l, http = SafeHttp.request) { const r = await http(l.pricesUrl, { headers: { Accept: 'application/json, text/csv', ...(l.key ? { Authorization: `Bearer ${l.key}` } : {}), ...(l.account ? { 'X-Account': l.account } : {}) } }); if (r.status < 200 || r.status > 299) throw new Error(`The wholesaler answered ${r.status}`); return readPrices(r.body); }
/** Send one order. The same order number is sent each time, so trying again never orders twice. */
export async function placeWholesale(l, order, http = SafeHttp.request) { const r = await http(l.ordersUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': order.id, ...(l.key ? { Authorization: `Bearer ${l.key}` } : {}) }, body: JSON.stringify({ account: l.account ?? '', ...order }) }); if (r.status < 200 || r.status > 299) throw new Error(`The wholesaler answered ${r.status}`); }
