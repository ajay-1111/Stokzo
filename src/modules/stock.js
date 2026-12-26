// Products, stock levels, deliveries, counts and low-stock alerts.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { canUndo, changesIn } from './undo.js';
import { int, id, text, oneOf, date, list, emailAddress } from '../shared/Validator.js';
import { now, fromNow, local, addDays, niceDay } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { audit } from '../shared/AuditTrail.js';
import { amountText, barcodeForms, normaliseScan, weighTotal } from '../../shared/rules.js';
import { queueEmail, queueEvent, queueShelf as shelfQueue, addressOf } from './notify.js';
import { settings, integration } from './settings.js';
import { recalled } from './care.js';
import { tellPhones } from './push.js';
import { learnPrice } from './trips.js';

/** Tell electronic shelf labels a price, if the shop has them. */
export const queueShelf = async (ctx, p) => { if ((await settings(ctx.db, ctx.shop.id)).shelf.provider !== 'none') await shelfQueue(ctx, p); };
/** Record stock going in or out. items: [{ productId, qty }]. Always in the same order, so two tills never block each other. */
export const moveStock = (db, shopId, items, reason, ref, userId, note = null) => (items.length
  ? db.run(`INSERT INTO stock_movements (shop_id,product_id,qty,reason,ref,note,user_id,at) SELECT ?,x."productId",x.qty,?,?,?,?,? FROM jsonb_to_recordset(?::jsonb) AS x("productId" int, qty int) ORDER BY x."productId"`, shopId, reason, ref, note, userId, now(), JSON.stringify(items)) : 0);

/** Things sold by weight are counted in grams, so a thousand times as many fit. */
const most = (soldBy, n) => (soldBy === 'weight' ? n * 1000 : n);
/** What an amount of a product cost. Things sold by weight have a cost for a kilogram. */
export const costOf = (cost, qty, soldBy) => (soldBy === 'weight' ? weighTotal(cost, qty) : cost * qty);
/** Find a product from anything a scanner can send. */
export async function findByBarcode(db, code) {
  const forms = barcodeForms(normaliseScan(code)), rows = await db.all('SELECT code,product_id FROM barcodes WHERE code=ANY(?)', forms);
  return forms.map(f => rows.find(r => r.code === f)?.product_id).find(Boolean) ?? null;
}
/** Tobacco and vapes may never be promoted, and some nations do not allow alcohol to be sold cheaper in quantity. */
export const multibuyBanned = (shop, p) => ['all', shop.nation].some(k => config.age.multibuyBanned[k]?.includes(p.rule));
/** Offers that apply today, leaving out any product that may not be in one. */
export async function liveDeals(db, shop, day, products = null) {
  const deals = await db.all('SELECT id,name,qty,price,product_ids AS "productIds" FROM deals WHERE active=1 AND (starts_on IS NULL OR starts_on<=?) AND (ends_on IS NULL OR ends_on>=?) ORDER BY id', day, day);
  return products ? deals.map(d => ({ ...d, productIds: d.productIds.filter(p => products.has(p) && !multibuyBanned(shop, products.get(p))) })).filter(d => d.productIds.length) : deals;
}

/** Products with their stock and recent sales. */
const DEMAND = `SELECT p.*, c.name AS category, c.rule, c.vat_rate, s.name AS supplier, COALESCE(s.lead_days,${Number(config.stock.leadDays)}) AS lead_days, COALESCE(l.qty,0) AS stock, l.first_at,
  COALESCE((SELECT SUM(d.sold) FROM product_days d WHERE d.product_id=p.id AND d.day>=?),0) AS sold
  FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN stock_levels l ON l.product_id=p.id WHERE p.active=1`;

/** Add selling rate, reorder point and suggested order. e.g. 12 a day x 3 days + 12 spare = reorder at 48. Each order aims to last coverDays after it arrives. */
export function withDemand(p, coverDays = config.stock.coverDays) {
  const c = config.stock, days = Math.min(c.demandDays, Math.max(c.minimumDemandDays, p.first_at ? (Date.now() - Date.parse(p.first_at)) / 864e5 : c.minimumDemandDays));
  const perDay = Math.max(0, p.sold) / days;
  const reorderAt = Math.ceil(perDay * p.lead_days + p.safety_stock);
  const low = p.stock <= reorderAt && (reorderAt > 0 || p.stock < 0);
  const want = Math.ceil(perDay * (p.lead_days + coverDays) + p.safety_stock - p.stock);
  const suggest = low && want > 0 ? Math.ceil(want / p.case_size) * p.case_size : 0;
  return { ...p, perDay: Math.round(perDay * 10) / 10, reorderAt, low, suggest };
}
/** The first day that counts towards the selling rate. */
const since = () => addDays(now().slice(0, 10), -config.stock.demandDays);
/** Every product on sale, with its selling rate. */
export async function demandList(db, shopId) {
  const cover = (await settings(db, shopId)).stock.coverDays;
  return (await db.all(DEMAND + ' ORDER BY p.name', since())).map(p => withDemand(p, cover));
}

/** The product list for the till and the stock screen. Employees never receive costs. */
export async function products({ db, shop, user }) {
  const codes = new Map();
  for (const b of await db.all('SELECT code,product_id FROM barcodes ORDER BY code')) codes.set(b.product_id, [...(codes.get(b.product_id) ?? []), b.code]);
  const stopped = await recalled(db);
  return (await demandList(db, shop.id)).map(p => {
    const offer = !multibuyBanned(shop, p);
    const o = { id: p.id, name: p.name, categoryId: p.category_id, category: p.category, rule: p.rule, price: p.price, offerQty: offer ? p.offer_qty : null, offerPrice: offer ? p.offer_price : null,
      quick: p.quick_key, stock: p.stock, low: p.low, reorderAt: p.reorderAt, suggest: p.suggest, perDay: p.perDay, supplier: p.supplier, supplierId: p.supplier_id,
      caseSize: p.case_size, soldBy: p.sold_by, safety: p.safety_stock, keyItem: p.key_item, codes: codes.get(p.id) ?? [], container: p.container, containers: p.containers, marked: p.marked_price, daily: !!p.daily, online: !!p.online, recalled: stopped.get(p.id) ?? null };
    return user.role === 'staff' ? o : { ...o, cost: p.cost, floor: p.floor_price, labelDue: p.label_price !== p.price };
  });
}

/** A stored product in the shape saveProduct() takes, so one part can be changed and the rest kept. */
export const currentAs = p => ({ id: p.id, name: p.name, categoryId: p.category_id, supplierId: p.supplier_id, price: p.price, cost: p.cost, floor: p.floor_price, offerQty: p.offer_qty, offerPrice: p.offer_price, caseSize: p.case_size, safety: p.safety_stock, keyItem: p.key_item, quick: p.quick_key, active: !!p.active, soldBy: p.sold_by, container: p.container, containers: p.containers, marked: p.marked_price, daily: !!p.daily, online: !!p.online });
/** Add a product or change one. Prices below the lowest legal price are refused. */
export async function saveProduct(ctx, b) {
  const { db, shop, user } = ctx;
  return await db.tx(async () => {
    const name = text(b.name, 'Name', { max: 80 }), price = int(b.price, 'Price'), cost = int(b.cost ?? 0, 'Cost'), floor = int(b.floor ?? 0, 'Lowest legal price');
    const cat = await db.get('SELECT * FROM categories WHERE id=?', id(b.categoryId)) ?? fail('invalid', 'Choose a category');
    const supplier = b.supplierId ? (await db.get('SELECT id FROM suppliers WHERE id=?', id(b.supplierId)))?.id ?? fail('invalid', 'Supplier not found') : null;
    const oq = b.offerQty ? int(b.offerQty, 'Offer quantity', { min: 2, max: 99 }) : null, op = oq ? int(b.offerPrice, 'Offer price', { min: 1 }) : null;
    if (cat.rule === 'alcohol' && (price < floor || (oq && op < floor * oq))) fail('below_floor', 'That price or offer is below the lowest legal price', 409);
    if (oq && multibuyBanned(shop, cat)) fail('multibuy', cat.rule === 'alcohol' ? 'Alcohol cannot be sold cheaper in quantity here' : 'Tobacco and vapes may not be put on offer', 409);
    const soldBy = oneOf(b.soldBy ?? 'each', 'Sold by', ['each', 'weight']);
    if (soldBy === 'weight' && (oq || config.age.rules[cat.rule]?.minimum)) fail('weight', oq ? 'Offers are for items, not for things sold by weight' : 'Things with an age check are sold by the item, not by weight', 409);
    const v = [name, cat.id, supplier, price, cost, floor, oq, op, int(b.caseSize ?? 1, 'Case size', { min: 1, max: most(soldBy, 999) }), int(b.safety ?? 0, 'Spare stock', { max: most(soldBy, 9999) }), b.keyItem ? 1 : 0, b.quick ? 1 : 0, b.active === false ? 0 : 1, soldBy, oneOf(b.container ?? 'none', 'Container', ['none', 'plastic', 'metal', 'glass']), int(b.containers ?? 1, 'Containers in each', { min: 1, max: 99 }), b.marked ? int(b.marked, 'Price printed on the pack', { min: 1 }) : null, b.daily ? 1 : 0, b.online === false ? 0 : 1];
    let key = b.id == null ? null : id(b.id), undo;
    if (key != null) {
      const old = await db.get('SELECT * FROM products WHERE id=? FOR UPDATE', key) ?? fail('missing', 'Product not found', 404);
      if (old.sold_by !== soldBy && (await db.get('SELECT qty FROM stock_levels WHERE product_id=?', key))?.qty) fail('weight', 'Count its stock to zero first. Items and weights are counted differently.', 409);
      await db.run('UPDATE products SET name=?,category_id=?,supplier_id=?,price=?,cost=?,floor_price=?,offer_qty=?,offer_price=?,case_size=?,safety_stock=?,key_item=?,quick_key=?,active=?,sold_by=?,container=?,containers=?,marked_price=?,daily=?,online=? WHERE id=?', ...v, key);
      if (old.price !== price || old.cost !== cost) await audit(db, shop.id, user.id, 'price_change', key, { from: old.price, to: price, costFrom: old.cost, costTo: cost });
      const changes = changesIn(old, await db.get('SELECT * FROM products WHERE id=?', key)); if (Object.keys(changes).length) undo = await canUndo(ctx, 'edit', `Change to ${name}`, { rows: [{ table: 'products', id: key, name, changes }] });
    } else {
      key = await db.insert('INSERT INTO products (name,category_id,supplier_id,price,cost,floor_price,offer_qty,offer_price,case_size,safety_stock,key_item,quick_key,active,sold_by,container,containers,marked_price,daily,online,shop_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ...v, shop.id);
      await audit(db, shop.id, user.id, 'product_added', key, { name, price });
      if (b.openingStock) await moveStock(db, shop.id, [{ productId: key, qty: int(b.openingStock, 'Opening stock', { max: most(soldBy, 99999) }) }], 'opening', null, user.id);
      undo = await canUndo(ctx, 'edit', `Added ${name}`, { added: [key] });
    }
    if (b.codes && (!Array.isArray(b.codes) || b.codes.length > 50)) fail('invalid', 'Too many barcodes');
    for (const raw of b.codes ?? []) {
      const code = normaliseScan(String(raw));
      if (!code) continue;
      if (!/^[\x21-\x7e]{3,60}$/.test(code)) fail('invalid', `Barcode ${code} is not valid`);
      const owner = await findByBarcode(db, code);
      if (owner && owner !== key) fail('barcode_used', `Barcode ${code} already belongs to another product`, 409);
      if (!owner) await db.run('INSERT INTO barcodes (shop_id,code,product_id) VALUES (?,?,?)', shop.id, code, key);
    }
    const lookup = await integration(db, shop.id, 'catalogue'); if (lookup.plugin.learn) await lookup.plugin.learn(ctx, { name, codes: b.codes ?? [] });
    await queueEvent(ctx, 'product.saved', { id: key, name, price, codes: b.codes ?? [] });
    if (v[12]) await queueShelf(ctx, { id: key, name, price, offerQty: oq, offerPrice: op, soldBy, codes: (await db.all('SELECT code FROM barcodes WHERE product_id=? ORDER BY code', key)).map(c => c.code) });
    return { id: key, undo, warning: v[16] && price > v[16] ? `The pack says ${gbp(v[16])}. Charging more than the printed price can break pricing rules.` : undefined };
  });
}

/** Book in a delivery. Warns when a cost went up, with a price that keeps the old margin. */
export async function receive(ctx, b) {
  const { db, shop, user } = ctx, ref = text(b.reference, 'Reference', { optional: true });
  list(b.lines, 'Add what was delivered');
  return await db.tx(async () => {
    const warnings = [], moves = [], rows = []; let counted = 0;
    for (const l of b.lines) {
      const p = await db.get('SELECT p.*, c.vat_rate FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=?', id(l.productId)) ?? fail('invalid', 'Product not found');
      const qty = int(l.qty, 'Quantity', { min: 1, max: most(p.sold_by, 99999) });
      moves.push({ productId: p.id, qty }); counted += p.sold_by === 'weight' ? 1 : qty;
      if (l.expiresOn) { date(l.expiresOn, 'Expiry date'); rows.push({ table: 'batches', id: await db.insert('INSERT INTO batches (shop_id,product_id,expires_on,qty) VALUES (?,?,?,?)', shop.id, p.id, l.expiresOn, qty), name: p.name, changes: { cleared: [1, 0] } }); }
      if (l.cost != null) await learnPrice(db, shop, id(b.supplierId) || p.supplier_id, p, int(l.cost, 'Cost'));
      if (l.cost != null && l.cost !== p.cost) {
        await db.run('UPDATE products SET cost=? WHERE id=?', l.cost, p.id);
        await audit(db, shop.id, user.id, 'cost_change', p.id, { from: p.cost, to: l.cost }); rows.push({ table: 'products', id: p.id, name: p.name, changes: { cost: [p.cost, l.cost] } });
        if (l.cost > p.cost && p.cost > 0) {
          const net = p.price / (1 + p.vat_rate / 100), before = (net - p.cost) / net;
          // Shelf price that keeps the old margin, rounded up to a tidy price.
          const keep = before > 0 ? Math.ceil(((l.cost / (1 - before)) * (1 + p.vat_rate / 100)) / config.stock.roundPriceTo) * config.stock.roundPriceTo : null;
          warnings.push({ product: p.name, oldCost: p.cost, newCost: l.cost, price: p.price, marginBefore: Math.round(before * 100), marginNow: Math.round(((net - l.cost) / net) * 100), suggestedPrice: keep });
        }
      }
    }
    await moveStock(db, shop.id, moves, 'delivery', ref, user.id);
    await queueEvent(ctx, 'stock.changed', { reason: 'delivery', items: moves });
    await audit(db, shop.id, user.id, 'delivery_booked', ref, { lines: b.lines.length, items: counted });
    return { ok: true, warnings, undo: await canUndo(ctx, 'delivery', `Delivery of ${counted} items${ref ? `, ${ref}` : ''}`, { rows, moves: moves.map(m => ({ ...m, reason: 'delivery' })) }) };
  });
}

/** Correct a count, or write stock off. */
export async function adjust(ctx, b) {
  const { db, shop, user } = ctx;
  const reason = oneOf(b.reason, 'Reason', ['count', 'breakage', 'expired', 'theft', 'own_use', 'return_to_supplier']);
  return await db.tx(async () => {
    const p = await db.get('SELECT * FROM products WHERE id=? FOR UPDATE', id(b.productId)) ?? fail('invalid', 'Product not found');
    const have = (await db.get('SELECT qty FROM stock_levels WHERE product_id=?', p.id))?.qty ?? 0;
    const change = reason === 'count' ? int(b.qty, 'Counted', { max: most(p.sold_by, 99999) }) - have : -int(b.qty, 'Quantity', { min: 1, max: most(p.sold_by, 99999) });
    if (change) { await moveStock(db, shop.id, [{ productId: p.id, qty: change }], reason, null, user.id, text(b.note, 'Note', { optional: true })); await queueEvent(ctx, 'stock.changed', { reason, items: [{ productId: p.id, qty: change }] }); }
    await audit(db, shop.id, user.id, 'stock_adjusted', p.id, { reason, change, stock: have + change });
    await alertIfLow(ctx, [p.id]);
    return { stock: have + change, change, undo: change ? await canUndo(ctx, 'stock', `${p.name}: ${reason === 'count' ? `counted ${amountText(have + change, p.sold_by)}` : `${amountText(-change, p.sold_by)} taken off (${reason.replaceAll('_', ' ')})`}`, { moves: [{ productId: p.id, qty: change, reason }] }) : undefined };
  });
}

/** What to order now, grouped by supplier. */
export const orderList = async ({ db, shop }) => {
  const groups = {};
  for (const p of await demandList(db, shop.id)) if (p.low) {
    (groups[p.supplier ?? 'No supplier set'] ??= []).push({ id: p.id, supplierId: p.supplier_id, name: p.name, stock: p.stock, perDay: p.perDay, suggest: p.suggest, cases: p.suggest / p.case_size, caseSize: p.case_size, cost: costOf(p.cost, p.suggest, p.sold_by), soldBy: p.sold_by });
  }
  return groups;
};

/** People who asked for stock alerts. */
const alertPeople = db => db.all('SELECT id,name,email_enc FROM people WHERE active=1 AND stock_alerts=1 AND email_enc IS NOT NULL');

/** Key items alert straight away, once a day at most. Everything else waits for the morning list. */
export async function alertIfLow(ctx, ids) {
  const { db, shop } = ctx;
  const keys = await db.all(DEMAND + ' AND p.key_item=1 AND p.id=ANY(?)', since(), ids);
  if (!keys.length) return;
  const cover = (await settings(db, shop.id)).stock.coverDays, day = local(shop.timezone).date;
  for (const p of keys.map(k => withDemand(k, cover)).filter(k => k.low)) { await tellPhones(ctx, 'low', { title: `${p.name} is running out`, body: `${amountText(p.stock, p.sold_by)} left${p.suggest ? `. Order ${amountText(p.suggest, p.sold_by)}` : ''}`, view: 'stock' }, `low:${p.id}:${day}`); for (const u of await alertPeople(db)) await queueEmail(db, shop.id, addressOf(db, u), `Running out: ${p.name}`,
    `${amountText(p.stock, p.sold_by)} left at ${shop.name}.\n${p.suggest ? `Suggested order: ${amountText(p.suggest, p.sold_by)}${p.supplier ? ` from ${p.supplier}` : ''}.` : ''}`, `low:${p.id}:${day}:${u.id}`,
    { pic: 'low', shop: shop.name, title: `${p.name} is running out`, lead: `There ${p.stock === 1 ? 'is' : 'are'} ${amountText(p.stock, p.sold_by)} left at ${shop.name}.`, stats: [['Left', amountText(p.stock, p.sold_by)], ...(p.suggest ? [['Order', amountText(p.suggest, p.sold_by)]] : []), ...(p.supplier ? [['Supplier', p.supplier]] : [])], button: 'Open stock' }); }
}
/** The morning email: what to order and what is about to expire. */
export async function morningList(db, shop) {
  const groups = await orderList({ db, shop }), day = local(shop.timezone).date;
  const expiring = await expiringSoon({ db, shop });
  if (!Object.keys(groups).length && !expiring.length) return;
  let body = `Stock to order for ${shop.name}\n`;
  for (const [s, items] of Object.entries(groups)) body += `\n${s}\n` + items.map(i => `  ${i.name}: ${amountText(i.stock, i.soldBy)} left${i.suggest ? `, order ${amountText(i.suggest, i.soldBy)}` : ''}`).join('\n') + '\n';
  if (expiring.length) body += '\nExpiring soon\n' + expiring.map(e => `  ${e.name}: ${e.expires_on}`).join('\n');
  const n = Object.values(groups).flat().length;
  const view = { pic: 'list', shop: shop.name, title: n ? `${n} product${n === 1 ? '' : 's'} to order` : 'Dates to check', lead: `Your stock list for ${niceDay(day)}.`, button: 'Open stock',
    groups: [...Object.entries(groups).map(([title, items]) => ({ title, items: items.map(i => [i.name, `${amountText(i.stock, i.soldBy)} left`, i.suggest ? `Order ${amountText(i.suggest, i.soldBy)}` : '']) })), ...(expiring.length ? [{ title: 'Expiring soon', items: expiring.map(e => [e.name, niceDay(e.expires_on)]) }] : [])] };
  for (const u of await alertPeople(db)) await queueEmail(db, shop.id, addressOf(db, u), `Stock list for ${day}`, body, `list:${day}:${u.id}`, view);
}
/** Batches close to their date. */
export const expiringSoon = ({ db, shop }) => db.all(`SELECT b.id,p.name,p.sold_by AS "soldBy",b.expires_on,b.qty FROM batches b JOIN products p ON p.id=b.product_id
  WHERE b.cleared=0 AND b.expires_on<=? ORDER BY b.expires_on`, addDays(local(shop.timezone).date, config.stock.expiryDays));
/** Mark a batch as sold or cleared from the shelf. */
export const clearBatch = async (ctx, b) => {
  const [x] = await ctx.db.all('UPDATE batches SET cleared=1 WHERE id=? AND cleared=0 RETURNING id,product_id', id(b.id)); if (!x) return { ok: true };
  const { name } = await ctx.db.get('SELECT name FROM products WHERE id=?', x.product_id); return { ok: true, undo: await canUndo(ctx, 'batch', `${name}: dealt with`, { rows: [{ table: 'batches', id: x.id, name, changes: { cleared: [0, 1] } }] }) };
};
/** Every supplier with all their details. */
export const suppliers = ({ db }) => db.all('SELECT id,name,email,lead_days AS "leadDays" FROM suppliers ORDER BY name');
/** Add a supplier, or change one. */
export async function saveSupplier(ctx, b) {
  const { db, shop, user } = ctx;
  const name = text(b.name, 'Name'), email = emailAddress(b.email, { optional: true }), days = int(b.leadDays ?? config.stock.leadDays, 'Delivery days', { max: 60 }), have = b.id == null ? null : id(b.id);
  if (await db.get('SELECT 1 FROM suppliers WHERE lower(name)=lower(?) AND id IS DISTINCT FROM ?', name, have)) fail('exists', 'That supplier is already saved', 409);
  if (have) { const old = await db.get('SELECT * FROM suppliers WHERE id=? FOR UPDATE', have) ?? fail('missing', 'Supplier not found', 404); await db.run('UPDATE suppliers SET name=?,email=?,lead_days=? WHERE id=?', name, email, days, have); const changes = changesIn(old, { ...old, name, email, lead_days: days }); await audit(db, shop.id, user.id, 'supplier_changed', have, { name, leadDays: days }); return { id: have, undo: await canUndo(ctx, 'edit', `Change to ${name}`, { rows: [{ table: 'suppliers', id: have, name, changes }] }) }; }
  const key = await db.insert('INSERT INTO suppliers (shop_id,name,email,lead_days) VALUES (?,?,?,?)', shop.id, name, email, days);
  await audit(db, shop.id, user.id, 'supplier_added', key);
  return { id: key };
}
