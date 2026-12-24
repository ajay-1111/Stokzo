import { fail, int, text, oneOf, now, local, addDays, audit, gbp } from './core.js';
import { barcodeForms, normaliseScan, isRealDate } from '../public/rules.js';
import { queueEmail } from './notify.js';
import { niceDay } from './mail.js';
import { settings } from './settings.js';

export const moveStock = (db, shopId, productId, qty, reason, ref, userId, note = null) =>
  db.run('INSERT INTO stock_movements (shop_id,product_id,qty,reason,ref,note,user_id,at) VALUES (?,?,?,?,?,?,?,?)', shopId, productId, qty, reason, ref, note, userId, now());

export function findByBarcode(db, shopId, code) {
  for (const f of barcodeForms(normaliseScan(code))) {
    const r = db.get('SELECT product_id FROM barcodes WHERE shop_id=? AND code=?', shopId, f);
    if (r) return r.product_id;
  }
  return null;
}

const DEMAND = `SELECT p.*, c.name AS category, c.rule, c.vat_rate, s.name AS supplier, COALESCE(s.lead_days,2) AS lead_days,
  COALESCE((SELECT SUM(qty) FROM stock_movements m WHERE m.product_id=p.id),0) AS stock,
  COALESCE((SELECT -SUM(qty) FROM stock_movements m WHERE m.product_id=p.id AND m.reason IN ('sale','refund','manual_fix') AND m.at>=?),0) AS sold,
  (SELECT MIN(at) FROM stock_movements m WHERE m.product_id=p.id) AS first_at
  FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.shop_id=? AND p.active=1`;

/** Add selling rate, reorder point and suggested order. e.g. 12 a day x 3 days + 12 spare = reorder at 48. */
export function withDemand(p, coverDays = 7) { // each order aims to last coverDays after it arrives
  const days = Math.min(28, Math.max(7, p.first_at ? (Date.now() - Date.parse(p.first_at)) / 864e5 : 7));
  const perDay = Math.max(0, p.sold) / days;
  const reorderAt = Math.ceil(perDay * p.lead_days + p.safety_stock);
  const low = p.stock <= reorderAt && (reorderAt > 0 || p.stock < 0);
  const want = Math.ceil(perDay * (p.lead_days + coverDays) + p.safety_stock - p.stock);
  const suggest = low && want > 0 ? Math.ceil(want / p.case_size) * p.case_size : 0;
  return { ...p, perDay: Math.round(perDay * 10) / 10, reorderAt, low, suggest };
}
const since = () => new Date(Date.now() - 28 * 864e5).toISOString();
export function demandList(db, shopId) {
  const cover = settings(db, shopId).stock.coverDays;
  return db.all(DEMAND + ' ORDER BY p.name', since(), shopId).map(p => withDemand(p, cover));
}

export function products({ db, shop, user }) {
  const codes = new Map();
  for (const b of db.all('SELECT code,product_id FROM barcodes WHERE shop_id=?', shop.id)) codes.set(b.product_id, [...(codes.get(b.product_id) ?? []), b.code]);
  return demandList(db, shop.id).map(p => {
    const o = { id: p.id, name: p.name, categoryId: p.category_id, category: p.category, rule: p.rule, price: p.price, offerQty: p.offer_qty, offerPrice: p.offer_price,
      quick: p.quick_key, stock: p.stock, low: p.low, reorderAt: p.reorderAt, suggest: p.suggest, perDay: p.perDay, supplier: p.supplier, supplierId: p.supplier_id,
      caseSize: p.case_size, safety: p.safety_stock, keyItem: p.key_item, codes: codes.get(p.id) ?? [] };
    return user.role === 'staff' ? o : { ...o, cost: p.cost, floor: p.floor_price };
  });
}

export function saveProduct({ db, shop, user }, b) {
  return db.tx(() => {
    const name = text(b.name, 'Name', { max: 80 }), price = int(b.price, 'Price'), cost = int(b.cost ?? 0, 'Cost'), floor = int(b.floor ?? 0, 'Duty plus VAT floor');
    const cat = db.get('SELECT * FROM categories WHERE id=?', b.categoryId ?? 0) ?? fail('invalid', 'Choose a category');
    const supplier = b.supplierId ? db.get('SELECT id FROM suppliers WHERE id=? AND shop_id=?', b.supplierId, shop.id)?.id ?? fail('invalid', 'Supplier not found') : null;
    const oq = b.offerQty ? int(b.offerQty, 'Offer quantity', { min: 2, max: 99 }) : null, op = oq ? int(b.offerPrice, 'Offer price', { min: 1 }) : null;
    if (cat.rule === 'alcohol' && (price < floor || (oq && op < floor * oq))) fail('below_floor', 'That price or offer is below duty plus VAT', 409);
    const v = [name, cat.id, supplier, price, cost, floor, oq, op, int(b.caseSize ?? 1, 'Case size', { min: 1, max: 999 }), int(b.safety ?? 0, 'Spare stock', { max: 9999 }), b.keyItem ? 1 : 0, b.quick ? 1 : 0, b.active === false ? 0 : 1];
    let id = b.id;
    if (id) {
      const old = db.get('SELECT * FROM products WHERE id=? AND shop_id=?', id, shop.id) ?? fail('missing', 'Product not found', 404);
      db.run('UPDATE products SET name=?,category_id=?,supplier_id=?,price=?,cost=?,floor_price=?,offer_qty=?,offer_price=?,case_size=?,safety_stock=?,key_item=?,quick_key=?,active=? WHERE id=?', ...v, id);
      if (old.price !== price || old.cost !== cost) audit(db, shop.id, user.id, 'price_change', id, { from: old.price, to: price, costFrom: old.cost, costTo: cost });
    } else {
      id = Number(db.run('INSERT INTO products (name,category_id,supplier_id,price,cost,floor_price,offer_qty,offer_price,case_size,safety_stock,key_item,quick_key,active,shop_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ...v, shop.id).lastInsertRowid);
      audit(db, shop.id, user.id, 'product_added', id, { name, price });
      if (b.openingStock) moveStock(db, shop.id, id, int(b.openingStock, 'Opening stock', { max: 99999 }), 'opening', null, user.id);
    }
    for (const raw of b.codes ?? []) {
      const code = normaliseScan(raw);
      if (!code) continue;
      if (!/^[\x21-\x7e]{3,60}$/.test(code)) fail('invalid', `Barcode ${code} is not valid`);
      const owner = findByBarcode(db, shop.id, code);
      if (owner && owner !== id) fail('barcode_used', `Barcode ${code} already belongs to another product`, 409);
      if (!owner) db.run('INSERT INTO barcodes (shop_id,code,product_id) VALUES (?,?,?)', shop.id, code, id);
    }
    return { id };
  });
}

export function receive({ db, shop, user }, b) {
  if (!Array.isArray(b.lines) || !b.lines.length) fail('invalid', 'Add what was delivered');
  return db.tx(() => {
    const warnings = [];
    for (const l of b.lines) {
      const p = db.get('SELECT p.*, c.vat_rate FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=? AND p.shop_id=?', l.productId ?? 0, shop.id) ?? fail('invalid', 'Product not found');
      const qty = int(l.qty, 'Quantity', { min: 1, max: 99999 });
      moveStock(db, shop.id, p.id, qty, 'delivery', text(b.reference, 'Reference', { optional: true }), user.id);
      if (l.expiresOn) { if (!isRealDate(l.expiresOn)) fail('invalid', 'Expiry date is not valid'); db.run('INSERT INTO batches (shop_id,product_id,expires_on,qty) VALUES (?,?,?,?)', shop.id, p.id, l.expiresOn, qty); }
      if (l.cost != null && int(l.cost, 'Cost') !== p.cost) {
        db.run('UPDATE products SET cost=? WHERE id=?', l.cost, p.id);
        audit(db, shop.id, user.id, 'cost_change', p.id, { from: p.cost, to: l.cost });
        if (l.cost > p.cost && p.cost > 0) {
          const net = p.price / (1 + p.vat_rate / 100), before = (net - p.cost) / net;
          // Shelf price that keeps the old margin, rounded up to the next 5p.
          const keep = before > 0 ? Math.ceil(((l.cost / (1 - before)) * (1 + p.vat_rate / 100)) / 5) * 5 : null;
          warnings.push({ product: p.name, oldCost: p.cost, newCost: l.cost, price: p.price, marginBefore: Math.round(before * 100), marginNow: Math.round(((net - l.cost) / net) * 100), suggestedPrice: keep });
        }
      }
    }
    audit(db, shop.id, user.id, 'delivery_booked', b.reference, { lines: b.lines.length, items: b.lines.reduce((t, l) => t + l.qty, 0) });
    return { ok: true, warnings };
  });
}

export function adjust({ db, shop, user }, b) {
  const reason = oneOf(b.reason, 'Reason', ['count', 'breakage', 'expired', 'theft', 'own_use', 'return_to_supplier']);
  return db.tx(() => {
    const p = db.get('SELECT * FROM products WHERE id=? AND shop_id=?', b.productId ?? 0, shop.id) ?? fail('invalid', 'Product not found');
    const have = db.get('SELECT COALESCE(SUM(qty),0) q FROM stock_movements WHERE product_id=?', p.id).q;
    const change = reason === 'count' ? int(b.qty, 'Counted', { max: 99999 }) - have : -int(b.qty, 'Quantity', { min: 1, max: 99999 });
    if (change) moveStock(db, shop.id, p.id, change, reason, null, user.id, text(b.note, 'Note', { optional: true }));
    audit(db, shop.id, user.id, 'stock_adjusted', p.id, { reason, change, stock: have + change });
    alertIfLow(db, shop, p.id);
    return { stock: have + change, change };
  });
}

export const orderList = ({ db, shop }) => {
  const groups = {};
  for (const p of demandList(db, shop.id)) if (p.low) {
    (groups[p.supplier ?? 'No supplier set'] ??= []).push({ id: p.id, name: p.name, stock: p.stock, perDay: p.perDay, suggest: p.suggest, cases: p.suggest / p.case_size, caseSize: p.case_size, cost: p.cost * p.suggest });
  }
  return groups;
};

const alertPeople = (db, shop) => db.all('SELECT name,email FROM users WHERE shop_id=? AND active=1 AND stock_alerts=1', shop.id);

/** Key items alert straight away, once a day at most. Everything else waits for the morning list. */
export function alertIfLow(db, shop, productId) {
  if (!db.get('SELECT 1 FROM products WHERE id=? AND key_item=1', productId)) return;
  const p = withDemand(db.get(DEMAND + ' AND p.id=?', since(), shop.id, productId) ?? { sold: 0, stock: 1, lead_days: 0, safety_stock: 0, case_size: 1 }, settings(db, shop.id).stock.coverDays);
  if (!p.low) return;
  const day = local(shop.timezone).date;
  for (const u of alertPeople(db, shop)) queueEmail(db, shop.id, u.email, `Running out: ${p.name}`,
    `${p.stock} left at ${shop.name}.\n${p.suggest ? `Suggested order: ${p.suggest}${p.supplier ? ` from ${p.supplier}` : ''}.` : ''}`, `low:${p.id}:${day}:${u.email}`,
    { pic: 'low', shop: shop.name, title: `${p.name} is running out`, lead: `There ${p.stock === 1 ? 'is' : 'are'} ${p.stock} left at ${shop.name}.`, stats: [['Left', p.stock], ...(p.suggest ? [['Order', p.suggest]] : []), ...(p.supplier ? [['Supplier', p.supplier]] : [])], button: 'Open stock' });
}
export function morningList(db, shop) {
  const groups = orderList({ db, shop }), day = local(shop.timezone).date;
  const expiring = expiringSoon({ db, shop });
  if (!Object.keys(groups).length && !expiring.length) return;
  let body = `Stock to order for ${shop.name}\n`;
  for (const [s, items] of Object.entries(groups)) body += `\n${s}\n` + items.map(i => `  ${i.name}: ${i.stock} left${i.suggest ? `, order ${i.suggest}` : ''}`).join('\n') + '\n';
  if (expiring.length) body += '\nExpiring soon\n' + expiring.map(e => `  ${e.name}: ${e.expires_on}`).join('\n');
  const n = Object.values(groups).flat().length;
  const view = { pic: 'list', shop: shop.name, title: n ? `${n} product${n === 1 ? '' : 's'} to order` : 'Dates to check', lead: `Your stock list for ${niceDay(day)}.`, button: 'Open stock',
    groups: [...Object.entries(groups).map(([title, items]) => ({ title, items: items.map(i => [i.name, `${i.stock} left`, i.suggest ? `Order ${i.suggest}` : '']) })), ...(expiring.length ? [{ title: 'Expiring soon', items: expiring.map(e => [e.name, niceDay(e.expires_on)]) }] : [])] };
  for (const u of alertPeople(db, shop)) queueEmail(db, shop.id, u.email, `Stock list for ${day}`, body, `list:${shop.id}:${day}:${u.email}`, view);
}
export const expiringSoon = ({ db, shop }) => db.all(`SELECT b.id,p.name,b.expires_on,b.qty FROM batches b JOIN products p ON p.id=b.product_id
  WHERE b.shop_id=? AND b.cleared=0 AND b.expires_on<=? ORDER BY b.expires_on`, shop.id, addDays(local(shop.timezone).date, 14));
export const clearBatch = ({ db, shop }, b) => { db.run('UPDATE batches SET cleared=1 WHERE id=? AND shop_id=?', b.id ?? 0, shop.id); return { ok: true }; };

export function addSupplier({ db, shop }, b) {
  const email = text(b.email, 'Email', { optional: true });
  if (email && !/^\S+@\S+\.\S+$/.test(email)) fail('invalid', 'Email is not valid');
  if (db.get('SELECT 1 FROM suppliers WHERE shop_id=? AND name=?', shop.id, text(b.name, 'Name'))) fail('exists', 'That supplier is already saved', 409);
  return { id: Number(db.run('INSERT INTO suppliers (shop_id,name,email,lead_days) VALUES (?,?,?,?)', shop.id, text(b.name, 'Name'), email, int(b.leadDays ?? 2, 'Delivery days', { max: 60 })).lastInsertRowid) };
}
export const orderText = groups => Object.entries(groups).map(([s, i]) => `${s}\n${i.filter(x => x.suggest).map(x => `${x.name}: ${x.cases} case(s) of ${x.caseSize} (${gbp(x.cost)})`).join('\n')}`).join('\n\n');
