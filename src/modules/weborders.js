// Orders placed ahead: from the shop's own page, or from a delivery app. The customer pays and shows ID at the till, unless the app has already taken the money.
import { randomUUID } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { id, int, list, oneOf, text, uuid } from '../shared/Validator.js';
import { fromNow, local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { barcodeForms, depositFor, normaliseScan, priceLines } from '../../shared/rules.js';
import { find } from '../../shared/search.js';
import { recalled } from './care.js';
import { queueAnswer } from './notify.js';
import { tellPhones } from './push.js';
import { settings } from './settings.js';
import { liveDeals, multibuyBanned } from './stock.js';
import { APPS } from '../integrations/delivery.js';

const W = config.web, lock = (db, v) => (v ? db.vault.lock(v, 'web') : null), open = (db, v) => v && db.vault.unlock(v, 'web');
/** What may be ordered ahead: on sale, in stock, not recalled, not sold by weight, and never tobacco or vapes. */
async function menuOf(db) {
  const stop = await recalled(db); return (await db.all(`SELECT p.*,c.name AS category,c.rule,COALESCE(l.qty,0) AS stock FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN stock_levels l ON l.product_id=p.id WHERE p.active=1 AND p.online=1 AND p.sold_by='each' ORDER BY c.name,p.name`)).filter(p => p.stock > 0 && !W.never.includes(p.rule) && !stop.has(p.id));
}
/** Run something for the shop behind an order page. The page works only while the owner has it switched on. */
export async function forPage(db, slug, who, fn) {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) fail('missing', 'That shop was not found', 404); await limit(db, 'webShop', who); const s = await db.get('SELECT * FROM shop_by_link(?)', slug) ?? fail('missing', 'That shop was not found', 404);
  return db.as({ org: s.org_id, shop: s.shop_id }, async () => { const shop = await db.get('SELECT * FROM shops WHERE id=?', s.shop_id), cfg = (await settings(db, shop.id)).web; if (!cfg.on) fail('missing', 'That shop is not taking orders', 404); return fn({ db, shop, cfg }); });
}
/** The public order page: the shop, its words and what can be ordered. */
export const orderPage = async ({ db, shop, cfg }) => { const day = local(shop.timezone).date; return { shop: shop.name, about: cfg.about, minutes: cfg.minutes, most: W.mostEach, contact: (await settings(db, shop.id)).privacy.contact, keepDays: config.retention.shopperDays, products: (await menuOf(db)).map(p => ({ id: p.id, name: p.name, category: p.category, price: p.price, id18: !!config.age.rules[p.rule]?.minimum, deposit: depositFor(config.deposit, p, day) * config.deposit.pence, max: Math.min(W.mostEach, p.stock) })) }; };
/** Place an order. Prices come from the shop, never from the page. */
export async function placeOrder({ db, shop, cfg }, b, who) {
  await limit(db, 'webOrder', who); const key = uuid(b.id), have = await db.get('SELECT id FROM web_orders WHERE id=?', key); if (have) return orderState({ db }, key); const menu = new Map((await menuOf(db)).map(p => [p.id, p])), at = local(shop.timezone);
  const name = text(b.name, 'Your name', { max: 60 }), phone = text(b.phone, 'Your phone number', { max: 30 }); if (phone.replace(/\D/g, '').length < 7) fail('invalid', 'Check your phone number'); const want = new Map(); for (const l of list(b.lines, 'Your order', { max: W.mostLines })) want.set(id(l.productId), (want.get(id(l.productId)) ?? 0) + int(l.qty, 'How many', { min: 1, max: W.mostEach }));
  const lines = [...want].map(([k, qty]) => { const p = menu.get(k) ?? fail('gone', 'Something in your order has just sold out. Check it and try again.', 409); if (qty > p.stock) fail('gone', `There are only ${p.stock} of ${p.name}`, 409); return { p, productId: p.id, name: p.name, qty, price: p.price, offerQty: multibuyBanned(shop, p) ? null : p.offer_qty, offerPrice: multibuyBanned(shop, p) ? null : p.offer_price }; }), priced = priceLines(lines, await liveDeals(db, shop, at.date, menu)), total = priced.reduce((t, l) => t + l.total, 0) + lines.reduce((t, l) => t + depositFor(config.deposit, l.p, at.date) * l.qty, 0) * config.deposit.pence;
  if (total < cfg.least) fail('small', 'That order is below the smallest this shop takes', 409); const ref = String(((await db.get(`SELECT COUNT(*) n FROM web_orders WHERE source='shop'`)).n % 9000) + 1000 + Math.floor(Math.random() * 900));
  await db.run(`INSERT INTO web_orders (id,shop_id,source,ref,name_enc,phone_enc,note_enc,lines,total,ready_at) VALUES (?,?,'shop',?,?,?,?,?::jsonb,?,?)`, key, shop.id, ref, lock(db, name), lock(db, phone), lock(db, text(b.note, 'Note', { max: 200, optional: true })), JSON.stringify(lines.map((l, i) => ({ productId: l.productId, name: l.name, qty: l.qty, total: priced[i].total }))), total, fromNow({ minutes: cfg.minutes })); await tellPhones({ db, shop }, 'order', { title: 'New order', body: `${ref}, ${lines.length} thing${lines.length === 1 ? '' : 's'}`, view: 'online' }, `web:${key}`); return orderState({ db }, key);
}
/** What the customer's own page shows about their order. */
export const orderState = async ({ db }, key) => await db.get('SELECT id,ref,status,total,ready_at AS "readyAt",why,lines FROM web_orders WHERE id=?', uuid(key)) ?? fail('missing', 'Order not found', 404);
/** A customer changes their mind before the shop has accepted. */
export async function dropOrder({ db }, key) { if (!await db.run(`UPDATE web_orders SET status='cancelled',why='Cancelled by the customer',changed_at=now() WHERE id=? AND source='shop' AND status='new'`, uuid(key))) fail('late', 'The shop has already started. Please call them.', 409); return orderState({ db }, key); }

/** Orders for the till: everything open, then what is finished. */
export async function webOrders({ db, shop }) {
  const rows = await db.all(`SELECT * FROM web_orders ORDER BY (status IN ('new','accepted','ready')) DESC,at DESC LIMIT 200`), s = await settings(db, shop.id), link = await db.get('SELECT slug FROM shop_links'); return { on: s.web.on, slug: link?.slug ?? null, apps: Object.entries(APPS).filter(([k]) => s[k].provider !== 'none').map(([, v]) => v.title), list: rows.map(o => ({ id: o.id, source: o.source, from: APPS[o.source]?.title ?? 'Your page', ref: o.ref, status: o.status, name: open(db, o.name_enc), phone: open(db, o.phone_enc), note: open(db, o.note_enc), lines: o.lines, total: o.total, paid: o.paid, readyAt: o.ready_at, why: o.why, at: o.at })) };
}
/** How many are waiting for an answer. Asked often, so it is small. */
export const waitingOrders = async ({ db }) => ({ n: (await db.get(`SELECT COUNT(*) n FROM web_orders WHERE status='new'`)).n });
const NEXT = { new: ['accepted', 'refused'], accepted: ['ready', 'refused'], ready: ['refused'] };
/** Accept an order, say it is ready, or refuse it with a reason. */
export async function changeOrder(ctx, b) {
  const { db, shop, user } = ctx, status = oneOf(b.status, 'Status', ['accepted', 'ready', 'refused']); return db.tx(async () => {
    const o = await db.get('SELECT * FROM web_orders WHERE id=? FOR UPDATE', uuid(b.id)) ?? fail('missing', 'Order not found', 404), why = status === 'refused' ? text(b.why, 'Why', { max: 120 }) : null; if (!NEXT[o.status]?.includes(status)) fail('done', `This order is already ${o.status}`, 409);
    await db.run('UPDATE web_orders SET status=?,why=?,changed_at=now() WHERE id=?', status, why, o.id); if (APPS[o.source] && ['accepted', 'refused'].includes(status)) await queueAnswer(ctx, { app: o.source, remote: o.remote, status, why }, `${o.id}:${status}`); await audit(db, shop.id, user.id, `web_order_${status}`, o.id); return { ok: true };
  });
}
/** Hold an order while it is being paid for at the till. */
export async function holdOrder(db, key) { const o = await db.get('SELECT * FROM web_orders WHERE id=? FOR UPDATE', uuid(key)) ?? fail('missing', 'Order not found', 404); if (!['new', 'accepted', 'ready'].includes(o.status)) fail('done', `This order is already ${o.status}`, 409); return o; }
/** It has been handed over. */
export const orderSold = (db, key, saleId) => db.run(`UPDATE web_orders SET status='collected',sale_id=?,changed_at=now() WHERE id=?`, saleId, key);

/** An order from a delivery app, matched to this shop's products. The same order twice counts once. */
export async function appOrder(ctx, app, x) {
  const { db, shop } = ctx, products = await db.all('SELECT id,name FROM products WHERE active=1'), codes = await db.all('SELECT code,product_id FROM barcodes'), merged = new Map();
  for (const l of x.lines) { const byId = /^\d{1,9}$/.test(l.code) && products.find(p => p.id === Number(l.code)), forms = l.code ? barcodeForms(normaliseScan(l.code)) : [], near = find(l.name, products), p = products.find(q => q.id === codes.find(c => forms.includes(c.code))?.product_id) ?? (byId || (near.guessed ? null : near.items[0])), k = p?.id ?? l.name, old = merged.get(k); merged.set(k, { productId: p?.id ?? null, name: p?.name ?? l.name, qty: (old?.qty ?? 0) + l.qty, total: (old?.total ?? 0) + l.price * l.qty }); }
  const key = randomUUID(), n = await db.run('INSERT INTO web_orders (id,shop_id,source,ref,status,name_enc,phone_enc,note_enc,lines,total,paid,remote) VALUES (?,?,?,?,?,?,?,?,?::jsonb,?,true,?) ON CONFLICT (shop_id,source,ref) DO NOTHING', key, shop.id, app, x.ref, x.accepted ? 'accepted' : 'new', lock(db, x.name), lock(db, x.phone), lock(db, x.note), JSON.stringify([...merged.values()]), x.total, x.remote); if (n) await tellPhones(ctx, 'order', { title: `New ${APPS[app]?.title ?? 'partner'} order`, body: x.ref, view: 'online' }, `web:${key}`); return n ? key : (await db.get('SELECT id FROM web_orders WHERE source=? AND ref=?', app, x.ref)).id;
}
/** The app says an order was cancelled. */
export const appGone = ({ db }, app, remote) => db.run(`UPDATE web_orders SET status='cancelled',why='Cancelled in the app',changed_at=now() WHERE source=? AND remote=? AND status IN ('new','accepted','ready')`, app, remote);
/** Choose the address of the order page. */
export async function setPage({ db, shop, org }, slug) { const s = text(slug, 'Page address', { max: 40 }).toLowerCase(); if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s)) fail('invalid', 'Use letters, numbers and dashes, such as corner-shop'); try { await db.run('INSERT INTO shop_links (slug,org_id,shop_id) VALUES (?,?,?) ON CONFLICT (shop_id) DO UPDATE SET slug=EXCLUDED.slug', s, org, shop.id); } catch (e) { if (e.code === '23505') fail('exists', 'Another shop has that address. Try a different one.', 409); throw e; } }
