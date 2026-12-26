// The till: pricing a basket, taking a sale, refunds, card payments, shifts and the drawer.
import { randomUUID } from 'node:crypto';
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, text, oneOf, uuid, list, moment } from '../shared/Validator.js';
import { now, local } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { audit } from '../shared/AuditTrail.js';
import { approver, claim } from '../shared/Guard.js';
import { priceLines, vatInside, oldEnough, withinHours, barcodeForms, scaleLabel, spendPoints, weighTotal } from '../../shared/rules.js';
import { finishSale, queuePrint, kickBytes } from './hardware.js';
import { settings, integration } from './settings.js';
import { saleHash } from './records.js';
import { queueEvent } from './notify.js';
import { checkExtras } from './services.js';
import { giftCode, holdGift, loadGift, refundGift, spendGift, takeBackGift } from './gifts.js';
import { movePoints, emailOf } from './customers.js';
import { sendReceipt } from './receipts.js';
import { checkTabPayment, holdTab, moveTab, refundTab } from './tabs.js';
import { depositLine } from './deposits.js';
import { useReduction } from './rescue.js';
import { recalled } from './care.js';
import { idPassed } from './idcheck.js';
import { tellPhones } from './push.js';
import { holdOrder, orderSold } from './weborders.js';
import { alertIfLow, costOf, moveStock, findByBarcode, liveDeals, multibuyBanned } from './stock.js';

/**
 * Price a basket and apply every selling rule.
 * Online, a broken rule stops the sale. Offline sales have already happened, so the
 * broken rule is recorded as a flag for the owner instead of losing the sale.
 */
export async function checkBasket({ db, shop, user }, b, selling = false) {
  const flags = [];
  const broken = (code, message) => (b.offline ? flags.push(code) : fail(code, message, 409));
  list(b.lines, 'The basket', { min: b.extras?.length ? 0 : 1, max: config.till.maxLines });

  let when = new Date();
  if (b.offline) {
    const t = Date.parse(b.createdAt);
    if (Number.isNaN(t)) fail('invalid', 'Sale time is missing');
    if (t > Date.now() + 3e5 || t < Date.now() - config.till.offlineDays * 864e5) flags.push('check_time');
    if (t <= Date.now() && t > Date.now() - 366 * 864e5) when = new Date(t);
  }
  const at = local(shop.timezone, when);
  const seller = b.offline && b.soldBy && b.soldBy !== user.id
    ? await db.get('SELECT * FROM people WHERE id=?', id(b.soldBy)) ?? fail('invalid', 'Unknown seller') : user;
  if (seller.id !== user.id) flags.push('synced_by_other');

  const approvedBy = await approver(db, b.approver);
  const limit = Math.max(seller.manual_limit, approvedBy ? (approvedBy.role === 'owner' ? Infinity : approvedBy.manual_limit) : 0);
  const products = new Map((await db.all('SELECT p.*, c.rule, c.vat_rate FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=ANY(?)', b.lines.map(l => id(l.productId)))).map(p => [p.id, p]));
  const categories = b.lines.some(l => l.manual) ? new Map((await db.all('SELECT * FROM categories')).map(c => [c.id, c])) : null;
  const stopped = products.size ? await recalled(db) : new Map(), cuts = new Map(); for (const l of b.lines) if (l.reductionId && !cuts.has(l.reductionId)) cuts.set(l.reductionId, await useReduction(db, l.reductionId, b.lines.filter(x => x.reductionId === l.reductionId).reduce((t, x) => t + x.qty, 0), at.date, broken));
  const basket = b.lines.map(l => {
    const qty = int(l.qty, 'Quantity', { min: 1, max: config.till.maxQty });
    if (l.manual) return { manual: l, qty, price: int(l.price, 'Price', { min: 1, max: 1_000_000 }) };
    const p = products.get(l.productId) ?? fail('invalid', 'Product not found'), offer = !multibuyBanned(shop, p);
    if (p.sold_by === 'weight') { const w = weighed(p, l); return { p, sent: l, productId: null, qty, price: w.price, grams: w.grams }; } // offers are for items, never weights
    if (l.reductionId) { const r = cuts.get(l.reductionId); if (r.product_id !== p.id) fail('invalid', 'That sticker is for something else'); return { p, sent: l, cut: r, productId: null, qty, price: r.price }; } // a cleared price is never in an offer
    if (l.grams != null || l.label != null) fail('invalid', `${p.name} is sold by the item`);
    return { p, sent: l, productId: p.id, qty, price: p.price, offerQty: offer ? p.offer_qty : null, offerPrice: offer ? p.offer_price : null };
  });
  const priced = priceLines(basket, basket.some(l => l.p) ? await liveDeals(db, shop, at.date, products) : []);
  const rules = new Set();
  const lines = basket.map((l, i) => {
    let { total, deal } = priced[i], unit = l.price, category, out;
    if (l.manual) {
      const m = l.manual; category = categories.get(m.categoryId) ?? fail('invalid', 'Choose a category');
      oneOf(m.reason, 'Reason', Object.keys(config.till.reasons));
      const note = text(m.note, 'Note', { optional: true });
      if (m.reason === 'other' && !note) fail('note_needed', 'Add a short note for "Other"');
      if (total > limit) broken('over_limit', `${gbp(total)} is over the manual sale limit. A manager can approve it.`);
      out = { product_id: null, category_id: category.id, name: text(m.name, 'Name', { max: 80, optional: true }) ?? category.name, cost: null, manual_reason: m.reason, note, barcode: text(m.barcode, 'Barcode', { max: 60, optional: true }) };
    } else {
      const { p, sent } = l; category = p;
      if (!p.active) broken('inactive', `${p.name} is no longer sold`); if (stopped.has(p.id)) broken('recalled', `Do not sell ${p.name}. It has been recalled: ${stopped.get(p.id)}`);
      if (l.grams) unit = p.price;
      if (b.offline && sent.lineTotal != null && sent.lineTotal !== total) { total = int(sent.lineTotal, 'Line total', { min: 0 }); if (!l.grams) unit = Math.round(total / l.qty); flags.push('price_changed'); }
      if (config.age.rules[p.rule]?.floorPrice && total < p.floor_price * l.qty) broken('below_floor', `${p.name} is priced below the lowest legal price`);
      out = { product_id: p.id, category_id: p.category_id, name: p.name, cost: costOf(p.cost, l.grams ?? l.qty, p.sold_by), grams: l.grams ?? null, reduction_id: l.cut?.id ?? null, manual_reason: null, note: null, barcode: null };
    }
    rules.add(category.rule);
    return { grams: null, reduction_id: null, ...out, deal, rule: category.rule, qty: l.qty, unit_price: unit, line_total: total, vat_rate: category.vat_rate, points_off: 0 };
  });
  const extras = await checkExtras({ db, shop }, b, at.date, r => rules.add(r), limit, broken), deposit = depositLine(basket, at.date); if (deposit) extras.push(deposit);
  const points = b.customerId ? await usePoints({ db, shop }, b, lines, broken) : null;
  for (const l of lines) l.vat = vatInside(l.line_total, l.vat_rate);

  const checks = [...rules].map(r => config.age.rules[r]).filter(r => r?.minimum);
  if (checks.some(r => r.hours) && !withinHours(shop.alcohol_from, shop.alcohol_to, at.time))
    broken('hours', `Alcohol can only be sold from ${shop.alcohol_from} to ${shop.alcohol_to}`);
  let ageCheck = null;
  if (checks.length) {
    if (b.age?.method === 'looks25') ageCheck = `Looks ${config.age.looksOver} or over`;
    else if (b.offline && b.age?.method === 'id_checked') ageCheck = 'ID checked'; // the till checked it and kept no date
    else if (b.age?.method === 'id') {
      if (!checks.every(r => oldEnough(r, b.age.dob, at.date))) fail('too_young', 'This customer is not old enough. Refuse the sale.', 409);
      ageCheck = 'ID checked'; // the date of birth itself is never stored
    } else if (!b.offline && b.age?.method === 'digital') {
      if (!await idPassed(db, shop, b.age.check, [...rules].filter(r => config.age.rules[r]?.minimum), at.date, selling)) fail('age_needed', 'The digital check did not pass, or is too old. Ask for a card or passport.', 409);
      ageCheck = 'Digital ID checked';
    } else broken('age_needed', 'Check the customer’s age before taking payment');
  }
  const total = lines.reduce((s, l) => s + l.line_total, 0), due = total + extras.reduce((s, x) => s + x.amount, 0);
  return { lines, extras, points, total, due, vat: lines.reduce((s, l) => s + l.vat, 0), ageCheck, flags: [...new Set(flags)], when, at, seller, approvedBy };
}

/** The weight and price of something sold by weight: weighed at the till, or read from the label a shop scale printed. */
function weighed(p, l) {
  if (l.qty !== 1) fail('invalid', `Weigh each ${p.name} on its own line`);
  if (l.label == null) { const grams = int(l.grams, 'Weight in grams', { min: 1, max: config.till.maxGrams }); return { grams, price: weighTotal(p.price, grams) }; }
  const s = scaleLabel(String(l.label), config.till.scaleLabels) ?? fail('invalid', 'That scale label cannot be read');
  return s.grams ? { grams: s.grams, price: weighTotal(p.price, s.grams) } : { grams: Math.max(1, Math.round((s.pence * 1000) / Math.max(1, p.price))), price: s.pence }; // the customer pays what the label says
}
/** Whether points count on this kind of product. */
const counts = l => !config.loyalty.never.includes(l.rule);
/** Take points off the lines that allow it. Returns the customer, the points used and the points this basket earns. */
async function usePoints({ db, shop }, b, lines, broken) {
  const s = (await settings(db, shop.id)).loyalty, c = await db.get('SELECT id,points FROM customers WHERE id=? AND erased_at IS NULL', id(b.customerId)); if (!s.on || !c) { broken('customer', 'That customer is no longer in the scheme'); return null; }
  let spent = 0;
  if (b.points) {
    const want = int(b.points, 'Points', { min: 1, max: 10_000_000 }); if (want < s.least) broken('points', `Points can be used from ${s.least}`); if (want > c.points) broken('points', `This customer has ${c.points} points`);
    const allowed = lines.filter(counts), off = spendPoints(allowed.map(l => l.line_total), want, s.worth); spent = off.points; allowed.forEach((l, i) => { l.points_off = off.offs[i]; l.line_total -= off.offs[i]; });
  }
  return { customerId: c.id, spent, earned: Math.floor((lines.filter(counts).reduce((t, l) => t + l.line_total, 0) * s.perPound) / 100) };
}

/** Take a sale. The till makes the id, so sending the same sale twice counts it once. */
export async function createSale(ctx, b, again = false) {
  const { db, shop } = ctx;
  const saleId = uuid(b.id, 'Sale id is missing');
  try {
    return await db.tx(async () => {
      const seen = await db.get('SELECT * FROM sales WHERE id=?', saleId);
      if (seen) return { ...(await summary(db, seen)), duplicate: true };
      const s = await checkBasket(ctx, b, true);
      const shift = await db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL FOR SHARE', s.seller.id); // a drawer cannot be counted while a sale is going through it
      if (!shift) { if (b.offline) s.flags.push('no_shift'); else fail('no_shift', 'Count the drawer and start your shift first', 409); }
      const order = b.orderId ? await holdOrder(db, b.orderId) : null, payments = await checkPayments(ctx, b, s, order);
      const sale = await insertSale(db, { id: saleId, shop, user: s.seller, shift, kind: 'sale', ...s, customerId: s.points?.customerId, offline: b.offline, payments });
      for (const p of payments) if (p.attemptId) await db.run('UPDATE card_attempts SET sale_id=? WHERE id=?', sale.id, p.attemptId);
      await moveStock(db, shop.id, s.lines.filter(l => l.product_id).map(l => ({ productId: l.product_id, qty: -(l.grams ?? l.qty) })), 'sale', sale.id, s.seller.id);
      const by = { ...ctx, user: s.seller }, codes = [];
      for (const x of s.extras) { if (x.code) { const g = await loadGift(by, x.code, x.amount, sale.id, s.at.date); x.gift_id = g.id; codes.push({ code: x.code, balance: g.balance, expiresOn: g.expires_on }); } await insertExtra(db, shop, sale.id, x); }
      for (const p of payments) if (p.giftId) await spendGift(by, p.giftId, p.amount, sale.id);
      for (const p of payments) if (p.tabId) await moveTab(by, p.tabId, p.amount, 'bought', sale.id); for (const x of s.extras) if (x.tab_id) { await checkTabPayment(by, x.tab_id, x.amount); await moveTab(by, x.tab_id, -x.amount, 'paid', sale.id); }
      for (const l of s.lines) if (l.reduction_id) await db.run('UPDATE reductions SET sold=sold+?,ended_at=CASE WHEN sold+?>=qty THEN now() END WHERE id=?', l.qty, l.qty, l.reduction_id); if (order) await orderSold(db, order.id, sale.id);
      if (s.points) { const has = await db.get('SELECT points FROM customers WHERE id=? FOR UPDATE', s.points.customerId); if (!b.offline && has.points < s.points.spent) fail('points', `This customer has ${has.points} points`, 409); // another till may have just used them
        await movePoints(by, s.points.customerId, -s.points.spent, 'spent', { saleId: sale.id }); await movePoints(by, s.points.customerId, s.points.earned, 'earned', { saleId: sale.id }); }
      await alertIfLow(ctx, s.lines.map(l => l.product_id).filter(Boolean));
      if (s.approvedBy) await audit(db, shop.id, s.approvedBy.id, 'approved_manual_sale', sale.id);
      await audit(db, shop.id, s.seller.id, 'sale', sale.id, { total: sale.total, hash: await saleHash(db, sale.id) });
      await queueEvent(ctx, 'sale.made', { id: sale.id, total: sale.total, vat: sale.vat, at: sale.created_at, lines: s.lines.map(l => ({ productId: l.product_id, name: l.name, qty: l.qty, total: l.line_total })) });
      const cfg = await settings(db, shop.id);
      const card = s.points && await db.get('SELECT points,receipts FROM customers WHERE id=?', s.points.customerId);
      const printJob = b.offline ? null : await finishSale(db, shop, cfg, sale, s.lines, payments, { extras: s.extras, codes, points: card && { earned: s.points.earned, now: card.points } });
      if (card?.receipts && cfg.receipt.email) await sendReceipt(ctx, sale.id, await emailOf(db, s.points.customerId), true);
      return { ...(await summary(db, sale)), printJob, printer: cfg.printer.mode !== 'none' };
    });
  } catch (e) {
    if (e.code !== '23505' || !/^(sales_pkey|sales_shop_id_id_key)$/.test(e.constraint)) throw e;
    if (again) fail('invalid', 'Sale id already used'); // it belongs to another shop, which we never confirm
    return createSale(ctx, b, true); // the same sale arrived twice at the same moment
  }
}

/** Check that the payments are real and add up to the total. */
async function checkPayments(ctx, b, s, order) {
  const { db } = ctx; let gifts = 0, owing = 0;
  if (s.due < 0) return b.payments?.length === 1 && b.payments[0].method === 'cash' && b.payments[0].amount === s.due ? [{ method: 'cash', amount: s.due, tendered: null, attemptId: null }] : fail('payment_total', `Pay the customer ${gbp(-s.due)} in cash`, 409);
  list(b.payments, 'Add a payment', { max: config.till.maxPayments });
  const used = new Set(), out = [];
  for (const p of b.payments) {
    oneOf(p?.method, 'Payment', ['cash', 'card', 'card_unlinked', 'gift', 'tab', 'app']);
    const amount = int(p.amount, 'Payment amount', { min: s.due === 0 ? 0 : 1 });
    if (p.method === 'cash') {
      const tendered = p.tendered == null ? amount : int(p.tendered, 'Cash given');
      if (tendered < amount) fail('short_cash', 'The cash given is less than the amount due');
      out.push({ method: 'cash', amount, tendered, attemptId: null });
    } else if (p.method === 'card_unlinked') out.push({ method: p.method, amount, tendered: null, attemptId: null });
    else if (p.method === 'app') { if (!order?.paid) fail('invalid', 'Only an order already paid in a delivery app can be finished this way', 409); out.push({ method: 'app', amount, tendered: null, attemptId: null }); }
    else if (p.method === 'tab') { if (owing) fail('invalid', 'Use one tab'); owing += amount; if (b.offline) fail('tab', 'Tabs need a connection', 409); out.push({ method: 'tab', amount, tendered: null, attemptId: null, tabId: (await holdTab(ctx, p.tabId, amount)).id }); }
    else if (p.method === 'gift') { const code = giftCode(p.code); if (used.has(code)) fail('invalid', 'Use each gift card once'); used.add(code); gifts += amount; out.push({ method: 'gift', amount, tendered: null, attemptId: null, giftId: (await holdGift(ctx, code, amount, s.at.date)).id }); }
    else {
      const a = await db.get('SELECT * FROM card_attempts WHERE id=? FOR UPDATE', uuid(p.attemptId, 'The card payment is missing'));
      if (!a || a.status !== 'approved' || a.amount !== amount || a.sale_id || used.has(a.id)) fail('card', 'The card payment is not approved for this amount', 409);
      used.add(a.id);
      out.push({ method: 'card', amount, tendered: null, attemptId: a.id });
    }
  }
  if (out.reduce((t, p) => t + p.amount, 0) !== s.due) fail('payment_total', `Payments must add up to ${gbp(s.due)}`, 409);
  const goods = s.total + s.extras.filter(x => x.kind === 'deposit' && x.amount > 0).reduce((t, x) => t + x.amount, 0); if (owing && gifts + owing > goods) fail('tab', 'A tab can only pay for goods', 409); if (gifts > goods) fail('gift', 'A gift card can only pay for goods, not for lottery, services or another gift card', 409);
  return out;
}

/** Write one gift card or service that went through with a sale. */
const insertExtra = (db, shop, saleId, x) => db.run('INSERT INTO sale_extras (shop_id,sale_id,kind,service,name,amount,gift_id,refund_of,tab_id) VALUES (?,?,?,?,?,?,?,?,?)', shop.id, saleId, x.kind, x.service ?? null, x.name, x.amount, x.gift_id ?? null, x.refund_of ?? null, x.tab_id ?? null);
/** Write a sale or refund with its lines and payments. */
async function insertSale(db, { id, shop, user, shift, kind, refundOf = null, lines, payments, total, vat, ageCheck = null, approvedBy, offline, flags = [], note = null, when, at, customerId = null }) {
  const sale = await db.get(`INSERT INTO sales (id,shop_id,user_id,shift_id,kind,refund_of,total,vat,age_check,approved_by,offline,flags,note,created_at,received_at,local_date,local_hour,customer_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`, id, shop.id, user.id, shift?.id ?? null, kind, refundOf, total, vat, ageCheck,
    approvedBy?.id ?? null, offline ? 1 : 0, flags.join(','), note, when.toISOString(), now(), at.date, at.hour, customerId);
  await db.run(`INSERT INTO sale_lines (shop_id,sale_id,product_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost,manual_reason,note,barcode,refund_line,deal,grams,points_off,reduction_id)
    SELECT ?,?,x.product_id,x.category_id,x.name,x.qty,x.unit_price,x.line_total,x.vat_rate,x.vat,x.cost,x.manual_reason,x.note,x.barcode,x.refund_line,x.deal,x.grams,COALESCE(x.points_off,0),x.reduction_id
    FROM jsonb_to_recordset(?::jsonb) AS x(n int,product_id int,category_id int,name text,qty int,unit_price int,line_total int,vat_rate int,vat int,cost int,manual_reason text,note text,barcode text,refund_line bigint,deal text,grams int,points_off int,reduction_id int) ORDER BY x.n`,
    shop.id, id, JSON.stringify(lines.map((l, n) => ({ n, ...l }))));
  await db.run(`INSERT INTO payments (shop_id,sale_id,method,amount,tendered,attempt_id,gift_id,tab_id) SELECT ?,?,x.method,x.amount,x.tendered,x."attemptId",x."giftId",x."tabId" FROM jsonb_to_recordset(?::jsonb) AS x(n int,method text,amount int,tendered int,"attemptId" uuid,"giftId" int,"tabId" int) ORDER BY x.n`,
    shop.id, id, JSON.stringify(payments.map((p, n) => ({ n, ...p }))));
  return sale;
}

/** What the till needs to know after a sale. */
async function summary(db, sale) {
  const change = (await db.get(`SELECT COALESCE(SUM(tendered-amount),0) c FROM payments WHERE sale_id=? AND method='cash' AND tendered IS NOT NULL`, sale.id)).c;
  const p = await db.get('SELECT c.points FROM customers c WHERE c.id=?', sale.customer_id), paid = (await db.get('SELECT COALESCE(SUM(amount),0) t FROM payments WHERE sale_id=?', sale.id)).t;
  return { id: sale.id, total: sale.total, paid, points: p?.points ?? null, vat: sale.vat, change: Math.max(0, change), flags: sale.flags ? sale.flags.split(',') : [] };
}

/** One sale with its lines, and how much of each can still be refunded. */
export async function saleDetail({ db }, key) {
  const sale = await db.get('SELECT s.*, u.name AS seller FROM sales s JOIN users u ON u.id=s.user_id WHERE s.id=?', key) ?? fail('missing', 'Sale not found', 404);
  const lines = await db.all(`SELECT l.id, l.name, l.qty, l.grams, l.points_off, l.unit_price, l.line_total, l.manual_reason, l.note,
    l.qty + COALESCE((SELECT SUM(qty) FROM sale_lines r WHERE r.refund_line=l.id),0) AS refundable FROM sale_lines l WHERE l.sale_id=? ORDER BY l.id`, key);
  const extras = await db.all('SELECT x.id,x.kind,x.name,x.amount,NOT EXISTS (SELECT 1 FROM sale_extras r WHERE r.refund_of=x.id) AS refundable FROM sale_extras x WHERE x.sale_id=? ORDER BY x.id', key);
  return { sale, lines, extras, member: !!sale.customer_id, payments: await db.all('SELECT p.method,p.amount,p.tendered,g.last4 FROM payments p LEFT JOIN gift_cards g ON g.id=p.gift_id WHERE p.sale_id=? ORDER BY p.id', key) };
}
/** The latest sales, newest first. `before` carries on from the oldest one already shown. */
export const recentSales = ({ db }, b, _, q) => db.all(`SELECT s.id,s.kind,s.total,s.total+COALESCE((SELECT SUM(x.amount) FROM sale_extras x WHERE x.sale_id=s.id),0) AS paid,s.created_at,s.flags,s.offline,u.name AS seller FROM sales s
  JOIN users u ON u.id=s.user_id WHERE s.created_at<COALESCE(?::timestamptz,'infinity') ORDER BY s.created_at DESC LIMIT ?`, q.before ? moment(q.before, 'Date') : null, config.lists.most);

/** A refund is a new, negative sale linked to the original. Card refunds go through the provider first. */
export async function refund(ctx, b) {
  const { db, shop } = ctx;
  uuid(b.saleId, 'Choose a sale');
  if (b.method !== 'card') return recordRefund(ctx, b);
  uuid(b.id, 'Refund id is missing');
  const done = await claim(db, `refund:${b.saleId}`, config.till.refundClaimSeconds, async () => {
    const seen = await db.get('SELECT id,(SELECT SUM(amount) FROM payments WHERE sale_id=sales.id) AS total FROM sales WHERE id=?', b.id);
    if (seen) return seen;
    const { total, by } = await recordRefund(ctx, b, true); // check everything before any money moves
    const paid = await db.get(`SELECT a.* FROM payments p JOIN card_attempts a ON a.id=p.attempt_id WHERE p.sale_id=? AND p.method='card'`, b.saleId) ?? fail('invalid', 'This sale was not paid on the linked card machine');
    const back = (await db.get(`SELECT COALESCE(-SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.refund_of=? AND p.method='card'`, b.saleId)).t;
    if (-total > paid.amount - back) fail('invalid', `Only ${gbp(paid.amount - back)} of this sale was paid by card`, 409);
    const { provider, options } = await cardFor(ctx, paid.provider);
    const r = await provider.refund({ ...options, ref: paid.provider_ref, amount: -total, id: b.id });
    await audit(db, shop.id, ctx.user.id, 'card_refund_sent', b.saleId, { amount: -total, ref: r.ref });
    return recordRefund(ctx, b, false, by);
  });
  return done ? done.value : fail('busy', 'This sale is already being refunded', 409);
}
/** Work out and write a refund. A dry run checks everything and changes nothing. */
async function recordRefund(ctx, b, dryRun = false, agreed = null) {
  const { db, shop, user } = ctx;
  return await db.tx(async () => {
    await db.get('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', `refund:${b.saleId}`); // one refund of a sale at a time
    const by = agreed ?? await approver(db, b.approver) ?? (['manager', 'owner'].includes(user.role) && ctx.auth === 'password' ? user : fail('approval', 'A manager needs to approve refunds', 403));
    const original = await db.get(`SELECT * FROM sales WHERE id=? AND kind='sale'`, b.saleId) ?? fail('missing', 'Sale not found', 404);
    const shift = await db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL FOR SHARE', user.id) ?? fail('no_shift', 'Start your shift first', 409);
    const reason = text(b.reason, 'Reason');
    const method = oneOf(b.method, 'Refund to', ['cash', 'card', 'card_unlinked', 'gift', 'tab']);
    if (list(b.lines, 'Choose what to refund', { min: b.extras?.length ? 0 : 1 }) && new Set(b.lines.map(l => l.lineId)).size !== b.lines.length) fail('invalid', 'Choose what to refund');
    const lines = [];
    for (const r of b.lines) {
      const l = await db.get('SELECT * FROM sale_lines WHERE id=? AND sale_id=?', id(r?.lineId), original.id) ?? fail('invalid', 'Line not found');
      const done = await db.get('SELECT COALESCE(-SUM(qty),0) q, COALESCE(-SUM(line_total),0) t, COALESCE(-SUM(vat),0) v, COALESCE(-SUM(points_off),0) o FROM sale_lines WHERE refund_line=?', l.id);
      const qty = int(r.qty, 'Quantity', { min: 1, max: l.qty - done.q });
      const share = v => Math.round((v * (done.q + qty)) / l.qty); // rounding always adds back to the original
      const fix = await db.get('SELECT * FROM manual_fixes WHERE line_id=?', l.id);
      const productId = l.product_id ?? fix?.product_id ?? null;
      const cost = l.cost ?? fix?.cost ?? 0;
      lines.push({ product_id: productId, category_id: l.category_id, name: l.name, unit_price: l.unit_price, vat_rate: l.vat_rate, note: null, deal: l.deal, reduction_id: l.reduction_id, qty: -qty, line_total: -(share(l.line_total) - done.t), vat: -(share(l.vat) - done.v), grams: l.grams && -l.grams, points_off: -(share(l.points_off) - done.o),
        cost: b.restock ? -Math.round((cost * qty) / l.qty) : 0, refund_line: l.id, manual_reason: null, barcode: null });
    }
    const extras = [];
    for (const e of b.extras ?? []) {
      const x = await db.get('SELECT * FROM sale_extras WHERE id=? AND sale_id=?', id(e?.id), original.id) ?? fail('invalid', 'Item not found'); if (extras.some(o => o.refund_of === x.id) || await db.get('SELECT 1 FROM sale_extras WHERE refund_of=?', x.id)) fail('done', `${x.name} has already been refunded`, 409);
      if (x.gift_id) await takeBackGift(ctx, x.gift_id, x.amount); extras.push({ kind: x.kind, service: x.service, name: x.name, amount: -x.amount, gift_id: x.gift_id, tab_id: x.tab_id, refund_of: x.id });
    }
    const goods = lines.reduce((s, l) => s + l.line_total, 0), total = goods + extras.reduce((s, x) => s + x.amount, 0), when = new Date();
    if (total > 0 && method !== 'cash') fail('invalid', 'Take this money back in cash', 409);
    const giftId = method === 'gift' ? await refundGift(ctx, original.id, -total) : null, tabId = method === 'tab' ? await refundTab(ctx, original.id, -total) : null;
    if (dryRun) return { total, by };
    const sale = await insertSale(db, { id: b.method === 'card' ? b.id.toLowerCase() : randomUUID(), shop, user, shift, kind: 'refund', refundOf: original.id, lines, total: goods, customerId: original.customer_id,
      vat: lines.reduce((s, l) => s + l.vat, 0), approvedBy: by, note: reason, when, at: local(shop.timezone, when), payments: [{ method, amount: total, giftId, tabId }] });
    for (const x of extras) { if (x.gift_id) await takeBackGift(ctx, x.gift_id, -x.amount, sale.id); if (x.tab_id) await moveTab(ctx, x.tab_id, -x.amount, 'refund', sale.id); await insertExtra(db, shop, sale.id, x); }
    if (tabId) await moveTab(ctx, tabId, total, 'refund', sale.id); for (const l of lines) if (l.reduction_id && b.restock) await db.run('UPDATE reductions SET sold=GREATEST(0,sold+?) WHERE id=?', l.qty, l.reduction_id);
    if (giftId) await refundGift(ctx, original.id, 0, sale.id, -total);
    if (original.customer_id) await returnPoints(ctx, original, sale.id);
    if (b.restock) await moveStock(db, shop.id, lines.filter(l => l.product_id).map(l => ({ productId: l.product_id, qty: -(l.grams ?? l.qty) })), 'refund', sale.id, user.id);
    await audit(db, shop.id, by.id, 'refund', sale.id, { of: original.id, total, reason, hash: await saleHash(db, sale.id) });
    if (-total >= config.push.refundOver) await tellPhones(ctx, 'refund', { title: `Refund of ${gbp(-total)}`, body: `${user.name.split(' ')[0]} at ${shop.name}: ${reason}`, view: 'log' }, `refund:${sale.id}`, { not: by.id });
    await queueEvent(ctx, 'sale.refunded', { id: sale.id, of: original.id, total, restocked: !!b.restock });
    await finishSale(db, shop, await settings(db, shop.id), sale, lines, [{ method, amount: total }], { extras });
    return { id: sale.id, total };
  });
}

/** Put points back to how they would have been without the refunded part, however many refunds it takes. */
async function returnPoints(ctx, original, refundId) {
  const { db } = ctx, value = 'COALESCE(SUM(line_total+points_off),0)', all = (await db.get(`SELECT ${value} v FROM sale_lines WHERE sale_id=?`, original.id)).v, back = -(await db.get(`SELECT ${value} v FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE s.refund_of=?`, original.id)).v;
  if (!all || !await db.get('SELECT 1 FROM customers WHERE id=? AND erased_at IS NULL FOR UPDATE', original.customer_id)) return;
  for (const why of ['earned', 'spent']) {
    const first = (await db.get('SELECT COALESCE(SUM(points),0) p FROM point_moves WHERE sale_id=? AND reason=?', original.id, why)).p, undone = (await db.get(`SELECT COALESCE(SUM(m.points),0) p FROM point_moves m JOIN sales s ON s.id=m.sale_id WHERE s.refund_of=? AND m.note=?`, original.id, why)).p;
    await movePoints(ctx, original.customer_id, -Math.round((first * back) / all) - undone, 'refund', { saleId: refundId, note: why });
  }
}

/* ---- Manual sales to tidy up ---- */
/** Manual sales that have not been matched to a product. */
export const toFix = ({ db }) => db.all(`SELECT l.id,l.name,l.qty,l.unit_price,l.manual_reason,l.note,l.barcode,s.created_at,u.name AS seller,c.name AS category
  FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN users u ON u.id=s.user_id JOIN categories c ON c.id=l.category_id
  WHERE l.manual_reason IS NOT NULL AND l.qty>0 AND NOT EXISTS (SELECT 1 FROM manual_fixes f WHERE f.line_id=l.id) ORDER BY s.created_at LIMIT 500`);

/** Match a manual sale to a product, which corrects stock and profit and can teach the till a barcode. */
export async function fixManual(ctx, b) {
  const { db, shop, user } = ctx;
  return await db.tx(async () => {
    const l = await db.get(`SELECT * FROM sale_lines WHERE id=? AND manual_reason IS NOT NULL`, id(b.lineId)) ?? fail('missing', 'Manual sale not found', 404);
    if (await db.get('SELECT 1 FROM manual_fixes WHERE line_id=?', l.id)) fail('done', 'This one is already matched', 409);
    const p = await db.get('SELECT * FROM products WHERE id=?', id(b.productId)) ?? fail('invalid', 'Choose a product');
    const sold = p.sold_by === 'weight' ? Math.max(1, Math.round((l.line_total * 1000) / Math.max(1, p.price))) : l.qty; // the weight is worked out from what was paid
    await db.run('INSERT INTO manual_fixes (line_id,shop_id,product_id,cost,user_id,at) VALUES (?,?,?,?,?,?)', l.id, shop.id, p.id, costOf(p.cost, sold, p.sold_by), user.id, now());
    await moveStock(db, shop.id, [{ productId: p.id, qty: -sold }], 'manual_fix', l.sale_id, user.id);
    let learned = false;
    if (l.barcode && !await findByBarcode(db, l.barcode)) {
      await db.run('INSERT INTO barcodes (shop_id,code,product_id) VALUES (?,?,?)', shop.id, barcodeForms(l.barcode)[0], p.id); learned = true;
    }
    await audit(db, shop.id, user.id, 'matched_manual_sale', l.id, { product: p.id });
    await alertIfLow(ctx, [p.id]);
    return { ok: true, learned };
  });
}

/* ---- Card machine ---- */
/** The shop's card machine, or the one an earlier payment was made on. */
async function cardFor({ db, shop, http, cardTiming }, name) {
  const i = await integration(db, shop.id, 'payments', name);
  return { name: i.provider, provider: i.plugin, options: { http, ...cardTiming, ...i.options } };
}
/** Everything a card machine needs to know about one payment. */
const attemptOptions = async (ctx, a) => {
  const c = await cardFor(ctx, a.provider);
  return { provider: c.provider, options: { ...c.options, id: a.id, amount: a.amount, ref: a.provider_ref, saveRef: ref => ctx.db.run('UPDATE card_attempts SET provider_ref=? WHERE id=?', ref, a.id) } };
};
/** Save a result. An approved payment stays approved whatever arrives later. */
const settle = async ({ db, shop, user }, id, r) => await db.tx(async () => {
  const before = (await db.get('SELECT status FROM card_attempts WHERE id=? FOR UPDATE', id)).status;
  if (!['approved', 'declined'].includes(before) && before !== r.status) {
    await db.run('UPDATE card_attempts SET status=? WHERE id=?', r.status, id);
    await audit(db, shop.id, user.id, 'card_' + r.status, id);
  }
  return { id, status: (await db.get('SELECT status FROM card_attempts WHERE id=?', id)).status, message: r.message, ask: r.ask };
});
/** Ask the linked card machine for a payment. */
export async function takeCard(ctx, b) {
  const { db, shop, user } = ctx;
  uuid(b.id, 'Payment id is missing');
  const amount = int(b.amount, 'Amount', { min: 1 });
  const seen = await db.get('SELECT * FROM card_attempts WHERE id=?', b.id);
  if (seen) return { id: seen.id, status: seen.status };
  const { name, provider: machine } = await cardFor(ctx);
  if (!machine.linked) fail('card_unlinked', 'No linked card machine is set up. Use the separate machine.', 409);
  await db.run(`INSERT INTO card_attempts (id,shop_id,user_id,amount,status,created_at,provider) VALUES (?,?,?,?,'pending',?,?)`, b.id, shop.id, user.id, amount, now(), name);
  await audit(db, shop.id, user.id, 'card_started', b.id, { amount, provider: name });
  const { provider, options } = await attemptOptions(ctx, { id: b.id, amount, provider: name });
  let r; try { r = await provider.take(options); } catch { r = { status: 'unknown' }; }
  return await settle(ctx, b.id, r);
}
/** Ask the card machine about a payment again, or cancel it. */
const again = how => async (ctx, id) => {
  const a = await ctx.db.get('SELECT * FROM card_attempts WHERE id=?', id) ?? fail('missing', 'Payment not found', 404);
  if (['approved', 'declined'].includes(a.status)) return { id, status: a.status };
  const { provider, options } = await attemptOptions(ctx, a);
  let r; try { r = await provider[how](options); } catch { r = { status: 'unknown' }; }
  return await settle(ctx, id, r);
};
export const lookupCard = again('lookup'), cancelCard = again('cancel');
/** Say whether the signature on a card slip matches, for card machines that ask. */
export async function signCard(ctx, id, accepted) {
  const a = await ctx.db.get('SELECT * FROM card_attempts WHERE id=?', id) ?? fail('missing', 'Payment not found', 404), { provider, options } = await attemptOptions(ctx, a);
  if (['approved', 'declined'].includes(a.status) || !provider.sign) return { id, status: a.status };
  await audit(ctx.db, ctx.shop.id, ctx.user.id, accepted ? 'signature_accepted' : 'signature_refused', id);
  let r; try { r = await provider.sign(options, accepted); } catch { r = { status: 'unknown' }; }
  return await settle(ctx, id, r);
}
/** Print a receipt again. Never opens the drawer. */
export async function reprint({ db, shop }, id) {
  const { sale, lines, extras, payments } = await saleDetail({ db, shop }, id), cfg = await settings(db, shop.id);
  if (cfg.printer.mode === 'none') fail('no_printer', 'No receipt printer is set up', 409);
  return { printJob: await finishSale(db, shop, cfg, sale, lines, payments, { force: true, extras }) };
}

/* ---- Shifts and the drawer ---- */
/** Count the drawer and start selling. */
export const openShift = async ({ db, shop, user }, b) => {
  const float = int(b.float, 'Starting cash');
  if (await db.get('SELECT 1 FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id)) fail('open', 'Your shift is already open', 409);
  return { id: await db.insert('INSERT INTO shifts (shop_id,user_id,opened_at,float_pence) VALUES (?,?,?,?)', shop.id, user.id, now(), float) };
};
/** What should be in the drawer. */
export async function expectedCash(db, shift) {
  const pay = (await db.get(`SELECT COALESCE(SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.shift_id=? AND p.method='cash'`, shift.id)).t;
  const moved = (await db.get(`SELECT COALESCE(SUM(CASE kind WHEN 'pay_in' THEN amount WHEN 'no_sale' THEN 0 ELSE -amount END),0) t FROM drawer_events WHERE shift_id=?`, shift.id)).t;
  return shift.float_pence + pay + moved;
}
/** The count is entered before the expected figure is shown. */
export async function closeShift(ctx, b) {
  const { db, shop, user } = ctx;
  const counted = int(b.counted, 'Cash counted');
  return await db.tx(async () => {
    const s = await db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL FOR UPDATE', user.id) ?? fail('no_shift', 'You have no open shift', 409);
    const expected = await expectedCash(db, s);
    await db.run('UPDATE shifts SET closed_at=?, counted=?, expected=? WHERE id=?', now(), counted, expected, s.id);
    await audit(db, shop.id, user.id, 'closed_shift', s.id, { counted, expected });
    if (expected - counted >= config.push.shortOver) await tellPhones(ctx, 'short', { title: `Drawer short by ${gbp(expected - counted)}`, body: `${user.name.split(' ')[0]} at ${shop.name} counted ${gbp(counted)}.`, view: 'log' }, `short:${s.id}`, { not: user.id });
    await queueEvent(ctx, 'day.closed', { shift: s.id, counted, expected });
    return { counted, expected, difference: counted - expected };
  });
}
/** Open the drawer without a sale, or move cash in or out. */
export async function drawer(ctx, b) {
  const { db, shop, user } = ctx;
  const kind = oneOf(b.kind, 'Reason type', ['no_sale', 'pay_in', 'pay_out', 'safe_drop']);
  const amount = kind === 'no_sale' ? 0 : int(b.amount, 'Amount', { min: 1 });
  const reason = text(b.reason, 'Reason');
  const shift = await db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id) ?? fail('no_shift', 'Start your shift first', 409);
  await db.run('INSERT INTO drawer_events (shop_id,user_id,shift_id,kind,amount,reason,at) VALUES (?,?,?,?,?,?,?)', shop.id, user.id, shift.id, kind, amount, reason, now());
  await audit(db, shop.id, user.id, 'drawer_opened', kind, { amount, reason }); if (kind === 'no_sale') await tellPhones(ctx, 'drawer', { title: 'Drawer opened, no sale', body: `${user.name.split(' ')[0]} at ${shop.name}: ${reason}`, view: 'log' }, null, { not: user.id });
  const cfg = await settings(db, shop.id);
  return { ok: true, printJob: cfg.printer.mode === 'none' ? null : await queuePrint(db, shop.id, Buffer.alloc(0), kickBytes(cfg.drawer)), printer: cfg.printer.mode !== 'none' };
}
