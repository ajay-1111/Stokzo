// What each supplier charges, and the cheapest trip for everything that is running low.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, id, int, list, oneOf, text } from '../shared/Validator.js';
import { addDays, fromNow, local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard, limit } from '../shared/Guard.js';
import { SafeHttp } from '../shared/SafeHttp.js';
import { bestTrips } from '../../shared/trip.js';
import { find } from '../../shared/search.js';
import { fetchPrices, readPrices } from '../integrations/wholesale.js';
import { demandList, findByBarcode } from './stock.js';
import { createOrder } from './orders.js';

const C = config.trips;
/** Remember one price. An older price never replaces a newer one. */
const remember = (db, shop, supplierId, p, day, source) => db.run(`INSERT INTO supplier_prices AS s (shop_id,supplier_id,product_id,pack,price,seen_on,source) VALUES (?,?,?,?,?,?,?) ON CONFLICT (supplier_id,product_id) DO UPDATE SET pack=EXCLUDED.pack,price=EXCLUDED.price,seen_on=EXCLUDED.seen_on,source=EXCLUDED.source WHERE EXCLUDED.seen_on>=s.seen_on`, shop.id, supplierId, p.productId, p.pack, p.price, day, source);
/** Learn a price from a delivery that was just booked in. */
export const learnPrice = (db, shop, supplierId, product, cost) => (supplierId && cost > 0 && product.sold_by === 'each' ? remember(db, shop, supplierId, { productId: product.id, pack: product.case_size, price: cost * product.case_size }, local(shop.timezone).date, 'delivery') : null);
/** The supplier, or stop. */
const supplierRow = async (db, key) => await db.get('SELECT id,name FROM suppliers WHERE id=?', id(key)) ?? fail('missing', 'Supplier not found', 404);

/** Write down a price seen on a shelf or in a leaflet. */
export async function savePrice({ db, shop, user }, b) {
  const s = await supplierRow(db, b.supplierId), p = await db.get('SELECT id,name FROM products WHERE id=?', id(b.productId)) ?? fail('invalid', 'Choose a product'), today = local(shop.timezone).date, day = b.seenOn ? date(b.seenOn, 'Date') : today; if (day > today) fail('invalid', 'That date has not happened yet');
  if (b.remove) await db.run('DELETE FROM supplier_prices WHERE supplier_id=? AND product_id=?', s.id, p.id); else await remember(db, shop, s.id, { productId: p.id, pack: int(b.pack, 'How many in a pack', { min: 1, max: 99999 }), price: int(b.price, 'Price of a pack', { min: 1 }) }, day, 'typed'); await audit(db, shop.id, user.id, 'supplier_price', p.id, { supplier: s.id, price: b.price ?? null, pack: b.pack ?? null }); return { ok: true };
}
/** Match a list to our products, by barcode first and then by the exact name. */
async function takeList(ctx, supplierId, rows, source) {
  const { db, shop } = ctx, day = local(shop.timezone).date, products = await db.all(`SELECT id,name,sold_by FROM products WHERE active=1`), done = new Set(); let unknown = 0; for (const r of rows.slice(0, config.stock.importRows)) { const byName = () => { const f = find(r.name, products); return !f.guessed && f.items.length === 1 ? f.items[0].id : null; }, key = (r.code && await findByBarcode(db, r.code)) || (r.name && byName()); if (!key || done.has(key)) { if (!key) unknown++; continue; } done.add(key); await remember(db, shop, supplierId, { productId: key, pack: r.pack, price: r.price }, day, source); } return { matched: done.size, unknown };
}
/** Load a supplier's price list from a file. */
export async function importPrices(ctx, b) { const { db, shop, user } = ctx, s = await supplierRow(db, b.supplierId); let r; try { r = readPrices(text(b.text, 'The list', { max: 1_500_000 })); } catch (e) { if (e.status) throw e; fail('invalid', e.message); } const out = await db.tx(() => takeList(ctx, s.id, r.good, 'list')); await audit(db, shop.id, user.id, 'price_list', s.id, out); return { ...out, bad: r.bad }; }

/** How a wholesaler's own system is reached. The key is only ever shown as saved. */
export async function saveLink(ctx, b) {
  const { db, shop, user } = ctx; await Guard.password(db, user, b.password); const s = await supplierRow(db, b.supplierId); if (b.remove) { await db.run('DELETE FROM supplier_links WHERE supplier_id=?', s.id); await audit(db, shop.id, user.id, 'wholesaler_link_removed', s.id); return { ok: true }; }
  const url = (v, name) => { const t = text(v, name, { max: 500, optional: true }), bad = t && SafeHttp.problem(t); if (bad) fail('invalid', `${name}: ${bad}`); return t; }, prices = url(b.pricesUrl, 'Address for prices'), orders = url(b.ordersUrl, 'Address for orders'); if (!prices && !orders) fail('invalid', 'Add at least one address'); const had = await db.get('SELECT * FROM supplier_links WHERE supplier_id=?', s.id), key = text(b.key, 'Key', { max: 500, optional: true });
  await db.run('INSERT INTO supplier_links (supplier_id,shop_id,prices_url,orders_url,account,key_enc) VALUES (?,?,?,?,?,?) ON CONFLICT (supplier_id) DO UPDATE SET prices_url=EXCLUDED.prices_url,orders_url=EXCLUDED.orders_url,account=EXCLUDED.account,key_enc=EXCLUDED.key_enc', s.id, shop.id, prices, orders, text(b.account, 'Account number', { max: 60, optional: true }), key ? db.vault.lock(key, `wholesale:${s.id}`) : had?.key_enc ?? null); await audit(db, shop.id, user.id, 'wholesaler_link', s.id, { prices: !!prices, orders: !!orders }); return prices ? { ok: true, ...await askPrices(ctx, { supplierId: s.id }) } : { ok: true };
}
/** A link with its key ready to use. */
export async function linkOf(db, supplierId) { const l = await db.get('SELECT * FROM supplier_links WHERE supplier_id=?', supplierId); return l && { supplierId: l.supplier_id, pricesUrl: l.prices_url, ordersUrl: l.orders_url, account: l.account, key: l.key_enc && db.vault.unlock(l.key_enc, `wholesale:${l.supplier_id}`) }; }
/** Fetch today's prices from a wholesaler now. */
export async function askPrices(ctx, b) {
  const { db, shop } = ctx, s = await supplierRow(db, b.supplierId), l = await linkOf(db, s.id); if (!l?.pricesUrl) fail('missing', 'This supplier has no address for prices', 404); await limit(db, 'feed', shop.id); let said, ok = false, out = {};
  try { const r = await fetchPrices(l); out = await takeList(ctx, s.id, r.good, 'feed'); ok = true; said = `${out.matched} prices matched your products, ${out.unknown} are things you do not sell`; } catch (e) { said = e.message.slice(0, 200); } await db.run('UPDATE supplier_links SET last_at=now(),asked_at=now(),last_said=?,last_ok=? WHERE supplier_id=?', said, ok, s.id); return { fetched: ok, said, ...out };
}
/** Fetch every wholesaler's prices once a day. */
export async function dailyPrices(ctx) { for (const l of await ctx.db.all('UPDATE supplier_links SET asked_at=now() WHERE prices_url IS NOT NULL AND asked_at<? RETURNING supplier_id', fromNow({ hours: -C.feedHours }))) await askPrices(ctx, { supplierId: l.supplier_id }); }

/** What is known about prices, and the best trips for what is running low, plus anything added by hand. */
export async function trips({ db, shop }, b, _, q) {
  const today = local(shop.timezone).date, all = await db.all('SELECT x.supplier_id AS "supplierId",x.product_id AS "productId",x.pack,x.price,x.seen_on AS "seenOn",x.source,p.name FROM supplier_prices x JOIN products p ON p.id=x.product_id WHERE p.active=1 ORDER BY p.name'), extra = new Map(String(q.add ?? '').split(',').map(x => x.split(':').map(Number)).filter(([k, n]) => id(k) && Number.isInteger(n) && n > 0 && n < 100000)), low = (await demandList(db, shop.id)).filter(p => p.sold_by === 'each' && (p.suggest > 0 || extra.has(p.id)));
  const needs = low.map(p => ({ id: p.id, name: p.name, qty: extra.get(p.id) ?? p.suggest, usual: p.supplier_id })), stopCost = q.stop == null || q.stop === '' ? C.stopCost : int(Number(q.stop), 'Cost of one more stop', { max: 100000 }), plans = bestTrips(needs, all, { stopCost, mostStops: C.mostStops }), one = plans.find(p => p.stops.length === 1), best = plans[0] ?? null;
  const comparable = best && one && one.missing.length === best.missing.length && best.stops.length > 1 ? one : null, links = new Map((await db.all('SELECT supplier_id AS id,prices_url IS NOT NULL AS prices,orders_url IS NOT NULL AS orders,key_enc IS NOT NULL AS key,account,prices_url AS "pricesUrl",orders_url AS "ordersUrl",last_at AS at,last_said AS said,last_ok AS ok FROM supplier_links')).map(l => [l.id, l]));
  return { today, stopCost, staleDays: C.staleDays, oldFrom: addDays(today, -C.staleDays), needs, best, others: plans.slice(1, 4), one: comparable, saves: comparable ? comparable.worth - best.worth : 0, prices: all, suppliers: (await db.all('SELECT id,name FROM suppliers ORDER BY name')).map(s => ({ ...s, link: links.get(s.id) ?? null, known: all.filter(p => p.supplierId === s.id).length })) };
}
/** Make one draft order for each stop of a trip. */
export async function orderTrip(ctx, b) { const lines = list(b.lines, 'The trip').map(l => ({ supplierId: id(l.supplierId), productId: id(l.productId), qty: int(l.qty, 'Quantity', { min: 1, max: 99999 }) })), by = Map.groupBy(lines, l => l.supplierId), made = []; await ctx.db.tx(async () => { for (const [supplierId, some] of by) made.push((await createOrder(ctx, { supplierId, note: 'Cheapest trip', lines: some })).id); }); return { orders: made }; }
