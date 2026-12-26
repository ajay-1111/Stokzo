// Orders sent to suppliers, stock moved between shops, and offers across products.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { int, id, text, date, list } from '../shared/Validator.js';
import { now, local, niceDay } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { audit } from '../shared/AuditTrail.js';
import { alsoUndo, canUndo, changesIn } from './undo.js';
import { amountText } from '../../shared/rules.js';
import { costOf, moveStock, receive, multibuyBanned, findByBarcode } from './stock.js';
import { queueEmail, queueEvent, queueBuy } from './notify.js';

/* ---- Orders to suppliers ---- */
/** Recent orders with their lines. */
export async function orders({ db }) {
  const rows = await db.all('SELECT o.id,o.status,o.created_at,o.sent_at,o.note,s.name AS supplier,s.email IS NOT NULL AS "canEmail",EXISTS (SELECT 1 FROM supplier_links k WHERE k.supplier_id=o.supplier_id AND k.orders_url IS NOT NULL) AS "canSystem",u.name AS by FROM purchase_orders o LEFT JOIN suppliers s ON s.id=o.supplier_id JOIN users u ON u.id=o.created_by ORDER BY o.id DESC LIMIT ' + config.lists.most);
  const lines = await db.all('SELECT l.order_id,l.product_id AS "productId",p.name,p.sold_by AS "soldBy",l.qty,l.received,l.cost FROM order_lines l JOIN products p ON p.id=l.product_id WHERE l.order_id=ANY(?) ORDER BY p.name', rows.map(o => o.id));
  return rows.map(o => { const mine = lines.filter(l => l.order_id === o.id); return { ...o, lines: mine, total: mine.reduce((t, l) => t + costOf(l.cost, l.qty, l.soldBy), 0) }; });
}
/** Start an order to one supplier. */
export async function createOrder({ db, shop, user }, b) {
  list(b.lines, 'Choose what to order');
  return db.tx(async () => {
    const supplier = b.supplierId ? await db.get('SELECT * FROM suppliers WHERE id=?', id(b.supplierId)) ?? fail('invalid', 'Supplier not found') : null;
    const key = await db.insert('INSERT INTO purchase_orders (shop_id,supplier_id,created_by,created_at,note) VALUES (?,?,?,?,?)', shop.id, supplier?.id ?? null, user.id, now(), text(b.note, 'Note', { optional: true }));
    for (const l of b.lines) {
      const p = await db.get('SELECT id,cost,sold_by FROM products WHERE id=?', id(l.productId)) ?? fail('invalid', 'Product not found');
      await db.run('INSERT INTO order_lines (order_id,shop_id,product_id,qty,cost) VALUES (?,?,?,?,?) ON CONFLICT (order_id,product_id) DO UPDATE SET qty=order_lines.qty+EXCLUDED.qty', key, shop.id, p.id, int(l.qty, 'Quantity', { min: 1, max: p.sold_by === 'weight' ? 99999000 : 99999 }), p.cost);
    }
    await audit(db, shop.id, user.id, 'order_made', key, { lines: b.lines.length });
    return { id: key };
  });
}
/** Mark an order as sent, and email it to the supplier when asked. */
export async function sendOrder({ db, shop, user }, b) {
  return db.tx(async () => {
    const o = await db.get(`SELECT o.*,s.email,s.name AS supplier FROM purchase_orders o LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE o.id=? FOR UPDATE OF o`, id(b.id)) ?? fail('missing', 'Order not found', 404);
    if (o.status !== 'draft') fail('sent', 'This order has already been sent', 409);
    if (b.system) { if (!(await db.get('SELECT 1 FROM supplier_links WHERE supplier_id=? AND orders_url IS NOT NULL', o.supplier_id))) fail('no_link', 'This supplier has no address for orders', 409); await queueBuy({ db, shop }, { supplierId: o.supplier_id, order: { id: `${shop.id}-${o.id}`, shop: shop.name, note: o.note ?? '', lines: await db.all('SELECT p.name,l.qty,p.case_size AS pack,(SELECT code FROM barcodes c WHERE c.product_id=p.id ORDER BY code LIMIT 1) AS code FROM order_lines l JOIN products p ON p.id=l.product_id WHERE l.order_id=? ORDER BY p.name', o.id) } }, `order:${o.id}`); }
    if (b.email) {
      if (!o.email) fail('no_email', 'This supplier has no email address', 409);
      const lines = await db.all('SELECT p.name,p.sold_by,l.qty,p.case_size FROM order_lines l JOIN products p ON p.id=l.product_id WHERE l.order_id=? ORDER BY p.name', o.id), day = local(shop.timezone).date;
      await queueEmail(db, shop.id, o.email, `Order ${o.id} from ${shop.name}`, `Hello,\n\nPlease supply:\n\n${lines.map(l => `${amountText(l.qty, l.sold_by)}${l.sold_by === 'weight' ? '' : ' x'} ${l.name}`).join('\n')}\n\nOrder number: ${o.id}\n${shop.name}`, `order:${o.id}`,
        { pic: 'list', shop: shop.name, title: `Order ${o.id} from ${shop.name}`, lead: `Please supply these for our order of ${niceDay(day)}.`, groups: [{ title: 'Items', items: lines.map(l => [l.name, l.case_size > 1 ? `Cases of ${amountText(l.case_size, l.sold_by)}` : '', amountText(l.qty, l.sold_by)]) }] });
    }
    await db.run(`UPDATE purchase_orders SET status='sent', sent_at=? WHERE id=?`, now(), o.id);
    await audit(db, shop.id, user.id, 'order_sent', o.id, { emailed: !!b.email, system: !!b.system });
    return { ok: true };
  });
}
/** Book in all or part of an order. Works like any delivery, and keeps count of what is still to come. */
export async function receiveOrder(ctx, b) {
  const { db, shop, user } = ctx;
  list(b.lines, 'Add what was delivered');
  return db.tx(async () => {
    const o = await db.get('SELECT * FROM purchase_orders WHERE id=? FOR UPDATE', id(b.id)) ?? fail('missing', 'Order not found', 404);
    if (!['sent', 'part'].includes(o.status)) fail('closed', 'Send this order first', 409);
    const r = await receive(ctx, { supplierId: o.supplier_id, lines: b.lines, reference: `Order ${o.id}` });
    for (const l of b.lines) await db.run('UPDATE order_lines SET received=received+? WHERE order_id=? AND product_id=?', l.qty, o.id, id(l.productId));
    const left = (await db.get('SELECT COUNT(*) n FROM order_lines WHERE order_id=? AND received<qty', o.id)).n, status = left && !b.finish ? 'part' : 'received';
    await db.run('UPDATE purchase_orders SET status=? WHERE id=?', status, o.id); await alsoUndo(db, r.undo, { order: { id: o.id, lines: b.lines.map(l => ({ productId: l.productId, qty: l.qty })) }, orderRow: { table: 'purchase_orders', id: o.id, name: `Order ${o.id}`, changes: { status: [o.status, status] } } });
    await audit(db, shop.id, user.id, 'order_received', o.id, { status });
    return { ...r, status };
  });
}
/** Cancel an order that has not arrived. */
export async function cancelOrder(ctx, b) {
  const { db, shop, user } = ctx;
  return db.tx(async () => {
    const o = await db.get(`SELECT id,status FROM purchase_orders WHERE id=? AND status IN ('draft','sent') FOR UPDATE`, id(b.id)) ?? fail('closed', 'This order can no longer be cancelled', 409);
    await db.run(`UPDATE purchase_orders SET status='cancelled' WHERE id=?`, o.id); await audit(db, shop.id, user.id, 'order_cancelled', o.id);
    return { ok: true, undo: await canUndo(ctx, 'edit', `Order ${o.id} cancelled`, { rows: [{ table: 'purchase_orders', id: o.id, name: `Order ${o.id}`, changes: { status: [o.status, 'cancelled'] } }] }) };
  });
}

/* ---- Stock between shops in the same business ---- */
/** Moves to and from this shop. */
export const transfers = ({ db, shop }) => db.all(`SELECT t.id,t.status,t.sent_at,t.lines,f.name AS "from",o.name AS "to",t.to_shop=? AS incoming FROM transfers t JOIN shops f ON f.id=t.from_shop JOIN shops o ON o.id=t.to_shop ORDER BY t.id DESC LIMIT ${config.lists.most}`, shop.id);
/** Send stock to another shop. It leaves here now and arrives there when they accept it. */
export async function sendTransfer(ctx, b) {
  const { db, shop, org, user } = ctx;
  list(b.lines, 'Choose what to send');
  return db.tx(async () => {
    const to = await db.get('SELECT id FROM shops WHERE id=? AND id<>? AND active=1', id(b.toShop), shop.id) ?? fail('invalid', 'Choose another of your shops'), lines = [], moves = [];
    if (new Set(b.lines.map(l => l.productId)).size !== b.lines.length) fail('invalid', 'List each product once');
    for (const l of b.lines) {
      const p = await db.get('SELECT p.id,p.name,p.cost,p.sold_by,COALESCE(s.qty,0) AS stock FROM products p LEFT JOIN stock_levels s ON s.product_id=p.id WHERE p.id=?', id(l.productId)) ?? fail('invalid', 'Product not found'), qty = int(l.qty, 'Quantity', { min: 1, max: p.sold_by === 'weight' ? 99999000 : 99999 });
      if (qty > p.stock) fail('too_many', `Only ${amountText(Math.max(0, p.stock), p.sold_by)} of ${p.name} in stock`, 409);
      lines.push({ productId: p.id, name: p.name, soldBy: p.sold_by, qty, cost: p.cost, codes: (await db.all('SELECT code FROM barcodes WHERE product_id=?', p.id)).map(c => c.code) }); moves.push({ productId: p.id, qty: -qty });
    }
    const key = await db.insert('INSERT INTO transfers (org_id,from_shop,to_shop,lines,sent_by,sent_at) VALUES (?,?,?,?::jsonb,?,?)', org, shop.id, to.id, JSON.stringify(lines), user.id, now());
    await moveStock(db, shop.id, moves, 'transfer_out', String(key), user.id); await queueEvent(ctx, 'stock.changed', { reason: 'transfer_out', items: moves });
    await audit(db, shop.id, user.id, 'transfer_sent', key, { to: to.id, lines: lines.length });
    return { id: key };
  });
}
/** Accept stock from another shop. `match` says which of our products each unknown line is. The sending shop can take it back instead, if it has not been accepted. */
export async function finishTransfer(ctx, b) {
  const { db, shop, user } = ctx;
  return db.tx(async () => {
    const t = await db.get(`SELECT * FROM transfers WHERE id=? AND status='sent' FOR UPDATE`, id(b.id)) ?? fail('missing', 'That move is already finished', 404), back = t.from_shop === shop.id, moves = [], unknown = [];
    for (const l of t.lines) {
      let p = back ? l.productId : null;
      for (const c of back ? [] : l.codes) p ??= await findByBarcode(db, c);
      if (!p && b.match?.[l.productId]) p = (await db.get('SELECT id FROM products WHERE id=?', id(b.match[l.productId])))?.id;
      if (p) moves.push({ productId: p, qty: l.qty }); else unknown.push({ productId: l.productId, name: l.name, qty: l.qty });
    }
    if (unknown.length) return { unknown };
    await moveStock(db, shop.id, moves, 'transfer_in', String(t.id), user.id); await queueEvent(ctx, 'stock.changed', { reason: 'transfer_in', items: moves });
    await db.run('UPDATE transfers SET status=?, done_by=?, done_at=? WHERE id=?', back ? 'returned' : 'received', user.id, now(), t.id);
    await audit(db, shop.id, user.id, back ? 'transfer_returned' : 'transfer_received', t.id);
    return { ok: true };
  });
}

/* ---- Offers across products ---- */
/** Every offer, with the names of its products. */
export const deals = ({ db }) => db.all(`SELECT d.id,d.name,d.qty,d.price,d.product_ids AS "productIds",d.starts_on AS "startsOn",d.ends_on AS "endsOn",d.active,(SELECT string_agg(p.name, ', ' ORDER BY p.name) FROM products p WHERE p.id=ANY(d.product_ids)) AS products FROM deals d ORDER BY d.active DESC, d.id DESC`);
/** Add or change an offer such as "any 3 of these for £5". */
export async function saveDeal(ctx, b) {
  const { db, shop, user } = ctx;
  const name = text(b.name, 'Name', { max: 60 }), qty = int(b.qty, 'How many', { min: 2, max: 24 }), price = int(b.price, 'Price', { min: 1 });
  if (!Array.isArray(b.productIds) || !b.productIds.length || b.productIds.length > 500) fail('invalid', 'Choose the products');
  const starts = b.startsOn ? date(b.startsOn, 'Start') : null, ends = b.endsOn ? date(b.endsOn, 'End') : null;
  if (starts && ends && ends < starts) fail('invalid', 'The offer ends before it starts');
  return db.tx(async () => {
    const ps = await db.all('SELECT p.id,p.name,p.floor_price,c.rule FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=ANY(?)', b.productIds.map(id));
    if (ps.length !== new Set(b.productIds).size) fail('invalid', 'Product not found');
    const banned = ps.filter(p => multibuyBanned(shop, p)); if (banned.some(p => p.rule === 'alcohol')) fail('multibuy', 'Alcohol cannot be sold cheaper in quantity here', 409); if (banned.length) fail('multibuy', 'Tobacco and vapes may not be put on offer', 409);
    const low = ps.find(p => p.rule === 'alcohol' && price < p.floor_price * qty); if (low) fail('below_floor', `That is below the lowest legal price for ${low.name} (${gbp(low.floor_price)} each)`, 409);
    const v = [name, qty, price, ps.map(p => p.id), starts, ends, b.active === false ? 0 : 1];
    const old = b.id ? await db.get('SELECT * FROM deals WHERE id=? FOR UPDATE', id(b.id)) ?? fail('missing', 'Offer not found', 404) : null;
    const key = old?.id ?? await db.insert('INSERT INTO deals (name,qty,price,product_ids,starts_on,ends_on,active,shop_id) VALUES (?,?,?,?,?,?,?,?)', ...v, shop.id);
    if (old) await db.run('UPDATE deals SET name=?,qty=?,price=?,product_ids=?,starts_on=?,ends_on=?,active=? WHERE id=?', ...v, key);
    await audit(db, shop.id, user.id, 'deal_saved', key, { qty, price, products: ps.length, active: v[6] });
    const now = await db.get('SELECT * FROM deals WHERE id=?', key); return { id: key, undo: await canUndo(ctx, 'edit', old ? `Change to the offer ${name}` : `Added the offer ${name}`, { rows: [{ table: 'deals', id: key, name, changes: changesIn(old ?? { ...now, active: 0 }, now) }] }) };
  });
}
