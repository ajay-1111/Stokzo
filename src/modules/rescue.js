// Selling food before its date instead of binning it: the price cut that should bring in the most, and a sticker that rings up the lower price.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { id, int } from '../shared/Validator.js';
import { addDays, daysBetween, local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { rescuePrice } from '../../shared/rules.js';
import { demandList, multibuyBanned } from './stock.js';
import { labelSheet } from './labels.js';
import { settings } from './settings.js';

const R = config.rescue;
/** Batches near their date, each with the price that should bring in the most money. */
export async function rescues({ db, shop }) {
  const today = local(shop.timezone).date, products = new Map((await demandList(db, shop.id)).map(p => [p.id, p])), rows = await db.all(`SELECT b.id,b.product_id,b.expires_on,b.qty,r.id AS cut,r.price AS cut_price,r.qty AS cut_qty,r.sold AS cut_sold FROM batches b LEFT JOIN reductions r ON r.batch_id=b.id AND r.ended_at IS NULL WHERE b.cleared=0 AND b.expires_on<=? ORDER BY b.expires_on,b.id`, addDays(today, R.days));
  return { today, list: rows.flatMap(b => { const p = products.get(b.product_id); if (!p) return []; const days = daysBetween(today, b.expires_on), left = Math.max(0, Math.min(b.qty, p.stock));
    const why = days < 1 ? 'Out of date. Take it off the shelf.' : p.sold_by === 'weight' ? 'Sold by weight, so change its price instead.' : multibuyBanned(shop, p) ? 'This kind may not be reduced to promote it.' : null, best = why || !left ? null : rescuePrice({ price: p.price, floor: p.rule === 'alcohol' ? p.floor_price : 0, qty: left, days, perDay: p.perDay }, R);
    return [{ id: b.id, productId: p.id, name: p.name, soldBy: p.sold_by, expiresOn: b.expires_on, days, qty: left, price: p.price, cost: p.cost, why, best, cut: b.cut && { id: b.cut, price: b.cut_price, qty: b.cut_qty, sold: b.cut_sold } }]; }) };
}
/** Make stickers at a lower price. Their own barcode brings up that price, for this many items only. */
export async function reduce({ db, shop, user }, b) {
  return db.tx(async () => {
    const x = await db.get('SELECT b.*,p.name,p.price,p.floor_price,p.sold_by,c.rule FROM batches b JOIN products p ON p.id=b.product_id JOIN categories c ON c.id=p.category_id WHERE b.id=? AND b.cleared=0 FOR UPDATE OF b', id(b.batchId)) ?? fail('missing', 'That batch has been dealt with', 404), qty = int(b.qty, 'How many', { min: 1, max: 9999 }), price = int(b.price, 'New price', { min: 1 });
    if (x.expires_on < local(shop.timezone).date) fail('late', 'It is out of date and cannot be sold', 409); if (x.sold_by === 'weight' || multibuyBanned(shop, x)) fail('invalid', 'This cannot be reduced with a sticker', 409); if (price >= x.price) fail('invalid', 'The new price should be lower', 409); if (x.rule === 'alcohol' && price < x.floor_price) fail('below_floor', 'That is below the lowest legal price', 409);
    await db.run('UPDATE reductions SET ended_at=now() WHERE batch_id=? AND ended_at IS NULL', x.id); const key = await db.insert(`INSERT INTO reductions (shop_id,product_id,batch_id,price,was,qty,code,ends_on,user_id) VALUES (?,?,?,?,?,?,gen_random_uuid()::text,?,?)`, shop.id, x.product_id, x.id, price, x.price, qty, x.expires_on, user.id);
    const body = R.starts + String(key).padStart(12 - R.starts.length, '0'), sum = [...body].reverse().reduce((t, d, i) => t + d * (i % 2 ? 1 : 3), 0), code = body + ((10 - (sum % 10)) % 10); await db.run('UPDATE reductions SET code=? WHERE id=?', code, key);
    await audit(db, shop.id, user.id, 'price_reduced', key, { product: x.product_id, from: x.price, to: price, qty }); return { id: key, code };
  });
}
/** Stop a lower price. */
export async function endReduction({ db, shop, user }, b) { if (!await db.run('UPDATE reductions SET ended_at=now() WHERE id=? AND ended_at IS NULL', id(b.id))) fail('done', 'That has already ended', 409); await audit(db, shop.id, user.id, 'reduction_ended', id(b.id)); return { ok: true }; }
/** Lower prices the till should know about, so they work without a connection too. */
export const liveReductions = (db, today) => db.all('SELECT id,product_id AS "productId",price,code,qty-sold AS "left" FROM reductions WHERE ended_at IS NULL AND ends_on>=? AND sold<qty ORDER BY id', today);
/** Hold a lower price while a sale uses it. */
export async function useReduction(db, key, qty, today, broken) {
  const r = await db.get('SELECT * FROM reductions WHERE id=?', id(key)) ?? fail('invalid', 'That sticker is not known'); if (r.ended_at || r.ends_on < today) broken('reduced_over', 'That lower price has ended'); else if (r.sold + qty > r.qty) broken('reduced_gone', `Only ${r.qty - r.sold} were reduced`); return r;
}
/** Stickers to print. */
export async function reductionLabels({ db, shop }, b, _, q) {
  const r = await db.get('SELECT r.*,p.name FROM reductions r JOIN products p ON p.id=r.product_id WHERE r.id=?', id(Number(q.id))) ?? fail('missing', 'Not found', 404), one = { name: `REDUCED ${r.name}`, price: r.price, code: r.code, sold_by: 'each' };
  return { raw: labelSheet(Array.from({ length: Math.min(r.qty, config.printing.labels.most) }, () => one), { shop, start: Math.max(1, Math.min(21, Number(q.start) || 1)) }), type: 'application/pdf', name: `reduced-${r.id}.pdf` };
}
