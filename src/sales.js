import { randomUUID } from 'node:crypto';
import { fail, int, text, oneOf, now, local, audit, approver, gbp } from './core.js';
import { lineTotal, vatInside, oldEnough, withinHours, barcodeForms, REASONS } from '../public/rules.js';
import { finishSale, queuePrint, kickBytes } from './hardware.js';
import { settings, secret } from './settings.js';
import { providers } from './cards.js';
import { saleHash } from './vault.js';
import { alertIfLow, moveStock, findByBarcode } from './stock.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Price a basket and apply every selling rule.
 * Online, a broken rule stops the sale. Offline sales have already happened, so the
 * broken rule is recorded as a flag for the owner instead of losing the sale.
 */
export function checkBasket({ db, shop, user }, b) {
  const flags = [];
  const broken = (code, message) => (b.offline ? flags.push(code) : fail(code, message, 409));
  if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 200) fail('invalid', 'The basket is empty');

  let when = new Date();
  if (b.offline) {
    const t = Date.parse(b.createdAt);
    if (Number.isNaN(t)) fail('invalid', 'Sale time is missing');
    if (t > Date.now() + 3e5 || t < Date.now() - 7 * 864e5) flags.push('check_time');
    if (t <= Date.now()) when = new Date(t);
  }
  const at = local(shop.timezone, when);
  const seller = b.offline && b.soldBy && b.soldBy !== user.id
    ? db.get('SELECT * FROM users WHERE id=? AND shop_id=?', b.soldBy, shop.id) ?? fail('invalid', 'Unknown seller') : user;
  if (seller.id !== user.id) flags.push('synced_by_other');

  const approvedBy = approver(db, shop.id, b.approver);
  const limit = Math.max(seller.manual_limit, approvedBy ? (approvedBy.role === 'owner' ? Infinity : approvedBy.manual_limit) : 0);
  const rules = new Set();
  const lines = b.lines.map(l => {
    const qty = int(l.qty, 'Quantity', { min: 1, max: 999 });
    let out, category;
    if (l.manual) {
      category = db.get('SELECT * FROM categories WHERE id=?', l.categoryId ?? 0) ?? fail('invalid', 'Choose a category');
      const price = int(l.price, 'Price', { min: 1, max: 1_000_000 });
      oneOf(l.reason, 'Reason', Object.keys(REASONS));
      const note = text(l.note, 'Note', { optional: true });
      if (l.reason === 'other' && !note) fail('note_needed', 'Add a short note for "Other"');
      if (price * qty > limit) broken('over_limit', `${gbp(price * qty)} is over the manual sale limit. A manager can approve it.`);
      out = { product_id: null, name: text(l.name, 'Name', { max: 80, optional: true }) ?? category.name, unit_price: price,
        line_total: price * qty, cost: null, manual_reason: l.reason, note, barcode: text(l.barcode, 'Barcode', { max: 60, optional: true }) };
    } else {
      const p = db.get('SELECT * FROM products WHERE id=? AND shop_id=?', l.productId ?? 0, shop.id) ?? fail('invalid', 'Product not found');
      if (!p.active) broken('inactive', `${p.name} is no longer sold`);
      category = db.get('SELECT * FROM categories WHERE id=?', p.category_id);
      let total = lineTotal(p.price, qty, p.offer_qty, p.offer_price), unit = p.price;
      if (b.offline && l.lineTotal != null && l.lineTotal !== total) {
        total = int(l.lineTotal, 'Line total', { min: 0 }); unit = Math.round(total / qty); flags.push('price_changed');
      }
      if (category.rule === 'alcohol' && total < p.floor_price * qty) broken('below_floor', `${p.name} is priced below duty plus VAT`);
      out = { product_id: p.id, name: p.name, unit_price: unit, line_total: total, cost: p.cost * qty, manual_reason: null, note: null, barcode: null };
    }
    rules.add(category.rule);
    return { ...out, category_id: category.id, qty, vat_rate: category.vat_rate, vat: vatInside(out.line_total, category.vat_rate) };
  });

  rules.delete('none');
  if (rules.has('alcohol') && !withinHours(shop.alcohol_from, shop.alcohol_to, at.time))
    broken('hours', `Alcohol can only be sold from ${shop.alcohol_from} to ${shop.alcohol_to}`);
  let ageCheck = null;
  if (rules.size) {
    if (b.age?.method === 'looks25') ageCheck = 'Looks 25 or over';
    else if (b.offline && b.age?.method === 'id_checked') ageCheck = 'ID checked'; // the till checked it and kept no date
    else if (b.age?.method === 'id') {
      if (![...rules].every(r => oldEnough(r, b.age.dob, at.date))) fail('too_young', 'This customer is not old enough. Refuse the sale.', 409);
      ageCheck = 'ID checked'; // the date of birth itself is never stored
    } else broken('age_needed', 'Check the customer’s age before taking payment');
  }
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  return { lines, total, vat: lines.reduce((s, l) => s + l.vat, 0), ageCheck, flags: [...new Set(flags)], when, at, seller, approvedBy };
}

export function createSale(ctx, b) {
  const { db, shop } = ctx;
  if (!UUID.test(b.id ?? '')) fail('invalid', 'Sale id is missing');
  const saleId = b.id.toLowerCase();
  return db.tx(() => {
    const seen = db.get('SELECT * FROM sales WHERE id=?', saleId);
    if (seen) return seen.shop_id === shop.id ? { ...summary(db, seen), duplicate: true } : fail('invalid', 'Sale id already used');
    const s = checkBasket(ctx, b);
    let shift = db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL', s.seller.id);
    if (!shift) { if (b.offline) s.flags.push('no_shift'); else fail('no_shift', 'Count the drawer and start your shift first', 409); }
    const payments = checkPayments(ctx, b, s);
    const sale = insertSale(db, { id: saleId, shop, user: s.seller, shift, kind: 'sale', ...s, offline: b.offline });
    for (const p of payments) {
      db.run('INSERT INTO payments (sale_id,method,amount,tendered,attempt_id) VALUES (?,?,?,?,?)', sale.id, p.method, p.amount, p.tendered, p.attemptId);
      if (p.attemptId) db.run('UPDATE card_attempts SET sale_id=? WHERE id=?', sale.id, p.attemptId);
    }
    for (const l of s.lines) if (l.product_id) { moveStock(db, shop.id, l.product_id, -l.qty, 'sale', sale.id, s.seller.id); alertIfLow(db, shop, l.product_id); }
    if (s.approvedBy) audit(db, shop.id, s.approvedBy.id, 'approved_manual_sale', sale.id);
    audit(db, shop.id, s.seller.id, 'sale', sale.id, { total: sale.total, hash: saleHash(db, sale.id) });
    const cfg = settings(db, shop.id);
    const printJob = b.offline ? null : finishSale(db, shop, cfg, sale, s.lines, payments);
    return { ...summary(db, sale), printJob, printer: cfg.printer.mode !== 'none' };
  });
}

function checkPayments({ db, shop }, b, s) {
  if (!Array.isArray(b.payments) || !b.payments.length || b.payments.length > 5) fail('invalid', 'Add a payment');
  const used = new Set();
  const out = b.payments.map(p => {
    oneOf(p.method, 'Payment', ['cash', 'card', 'card_unlinked']);
    const amount = int(p.amount, 'Payment amount', { min: s.total === 0 ? 0 : 1 });
    if (p.method === 'cash') {
      const tendered = p.tendered == null ? amount : int(p.tendered, 'Cash given');
      if (tendered < amount) fail('short_cash', 'The cash given is less than the amount due');
      return { method: 'cash', amount, tendered, attemptId: null };
    }
    if (p.method === 'card_unlinked') return { method: p.method, amount, tendered: null, attemptId: null };
    const a = db.get('SELECT * FROM card_attempts WHERE id=? AND shop_id=?', p.attemptId ?? '', shop.id);
    if (!a || a.status !== 'approved' || a.amount !== amount || a.sale_id || used.has(a.id)) fail('card', 'The card payment is not approved for this amount', 409);
    used.add(a.id);
    return { method: 'card', amount, tendered: null, attemptId: a.id };
  });
  if (out.reduce((t, p) => t + p.amount, 0) !== s.total) fail('payment_total', `Payments must add up to ${gbp(s.total)}`, 409);
  return out;
}

function insertSale(db, { id, shop, user, shift, kind, refundOf = null, lines, total, vat, ageCheck = null, approvedBy, offline, flags = [], note = null, when, at }) {
  db.run(`INSERT INTO sales (id,shop_id,user_id,shift_id,kind,refund_of,total,vat,age_check,approved_by,offline,flags,note,created_at,received_at,local_date,local_hour)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, shop.id, user.id, shift?.id ?? null, kind, refundOf, total, vat, ageCheck,
    approvedBy?.id ?? null, offline ? 1 : 0, flags.join(','), note, when.toISOString(), now(), at.date, at.hour);
  for (const l of lines) db.run(`INSERT INTO sale_lines (sale_id,product_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost,manual_reason,note,barcode,refund_line)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, l.product_id, l.category_id, l.name, l.qty, l.unit_price, l.line_total, l.vat_rate, l.vat, l.cost, l.manual_reason ?? null, l.note ?? null, l.barcode ?? null, l.refund_line ?? null);
  return db.get('SELECT * FROM sales WHERE id=?', id);
}

function summary(db, sale) {
  const change = db.get(`SELECT COALESCE(SUM(tendered-amount),0) c FROM payments WHERE sale_id=? AND method='cash'`, sale.id).c;
  return { id: sale.id, total: sale.total, vat: sale.vat, change: Math.max(0, change), flags: sale.flags ? sale.flags.split(',') : [] };
}

export function saleDetail({ db, shop }, id) {
  const sale = db.get('SELECT s.*, u.name AS seller FROM sales s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.shop_id=?', id, shop.id) ?? fail('missing', 'Sale not found', 404);
  const lines = db.all(`SELECT l.id, l.name, l.qty, l.unit_price, l.line_total, l.manual_reason, l.note,
    l.qty + COALESCE((SELECT SUM(qty) FROM sale_lines r WHERE r.refund_line=l.id),0) AS refundable FROM sale_lines l WHERE l.sale_id=?`, id);
  return { sale, lines, payments: db.all('SELECT method,amount,tendered FROM payments WHERE sale_id=?', id) };
}
export const recentSales = ({ db, shop }) => db.all(`SELECT s.id,s.kind,s.total,s.created_at,s.flags,s.offline,u.name AS seller FROM sales s
  JOIN users u ON u.id=s.user_id WHERE s.shop_id=? ORDER BY s.created_at DESC LIMIT 60`, shop.id);

/** A refund is a new, negative sale linked to the original. Card refunds go through the provider first. */
const refunding = new Set();
export async function refund(ctx, b) {
  const { db, shop } = ctx;
  if (b.method !== 'card') return recordRefund(ctx, b);
  if (!UUID.test(b.id ?? '')) fail('invalid', 'Refund id is missing');
  if (refunding.has(b.saleId)) fail('busy', 'This sale is already being refunded', 409);
  refunding.add(b.saleId);
  try {
    const seen = db.get('SELECT id,total FROM sales WHERE id=? AND shop_id=?', b.id, shop.id);
    if (seen) return seen;
    const { total } = recordRefund(ctx, b, true); // check everything before any money moves
    const paid = db.get(`SELECT a.* FROM payments p JOIN card_attempts a ON a.id=p.attempt_id WHERE p.sale_id=? AND p.method='card'`, b.saleId) ?? fail('invalid', 'This sale was not paid on the linked card machine');
    const back = db.get(`SELECT COALESCE(-SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.refund_of=? AND p.method='card'`, b.saleId).t;
    if (-total > paid.amount - back) fail('invalid', `Only ${gbp(paid.amount - back)} of this sale was paid by card`, 409);
    const { provider, options } = cardFor(ctx, paid.provider);
    const r = await provider.refund({ ...options, ref: paid.provider_ref, amount: -total, id: b.id });
    audit(db, shop.id, ctx.user.id, 'card_refund_sent', b.saleId, { amount: -total, ref: r.ref });
    return recordRefund(ctx, b);
  } finally { refunding.delete(b.saleId); }
}
function recordRefund(ctx, b, dryRun = false) {
  const { db, shop, user } = ctx;
  return db.tx(() => {
    const by = approver(db, shop.id, b.approver) ?? (['manager', 'owner'].includes(user.role) && ctx.auth === 'password' ? user : fail('approval', 'A manager needs to approve refunds', 403));
    const original = db.get(`SELECT * FROM sales WHERE id=? AND shop_id=? AND kind='sale'`, b.saleId ?? '', shop.id) ?? fail('missing', 'Sale not found', 404);
    const shift = db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id) ?? fail('no_shift', 'Start your shift first', 409);
    const reason = text(b.reason, 'Reason');
    const method = oneOf(b.method, 'Refund to', ['cash', 'card', 'card_unlinked']);
    if (!Array.isArray(b.lines) || !b.lines.length || new Set(b.lines.map(l => l.lineId)).size !== b.lines.length) fail('invalid', 'Choose what to refund');
    const lines = b.lines.map(r => {
      const l = db.get('SELECT * FROM sale_lines WHERE id=? AND sale_id=?', r.lineId ?? 0, original.id) ?? fail('invalid', 'Line not found');
      const done = db.get('SELECT COALESCE(-SUM(qty),0) q, COALESCE(-SUM(line_total),0) t, COALESCE(-SUM(vat),0) v FROM sale_lines WHERE refund_line=?', l.id);
      const qty = int(r.qty, 'Quantity', { min: 1, max: l.qty - done.q });
      const share = v => Math.round((v * (done.q + qty)) / l.qty); // rounding always adds back to the original
      const fix = db.get('SELECT * FROM manual_fixes WHERE line_id=?', l.id);
      const productId = l.product_id ?? fix?.product_id ?? null;
      const cost = l.cost ?? fix?.cost ?? 0;
      return { ...l, product_id: productId, qty: -qty, line_total: -(share(l.line_total) - done.t), vat: -(share(l.vat) - done.v),
        cost: b.restock ? -Math.round((cost * qty) / l.qty) : 0, refund_line: l.id, manual_reason: null, barcode: null };
    });
    const total = lines.reduce((s, l) => s + l.line_total, 0), when = new Date();
    if (dryRun) return { total };
    const sale = insertSale(db, { id: b.method === 'card' ? b.id.toLowerCase() : randomUUID(), shop, user, shift, kind: 'refund', refundOf: original.id, lines, total,
      vat: lines.reduce((s, l) => s + l.vat, 0), approvedBy: by, note: reason, when, at: local(shop.timezone, when) });
    db.run('INSERT INTO payments (sale_id,method,amount) VALUES (?,?,?)', sale.id, method, total);
    if (b.restock) for (const l of lines) if (l.product_id) moveStock(db, shop.id, l.product_id, -l.qty, 'refund', sale.id, user.id);
    audit(db, shop.id, by.id, 'refund', sale.id, { of: original.id, total, reason, hash: saleHash(db, sale.id) });
    finishSale(db, shop, settings(db, shop.id), sale, lines, [{ method, amount: total }]);
    return { id: sale.id, total };
  });
}

/* ---- Manual sales to tidy up ---- */
export const toFix = ({ db, shop }) => db.all(`SELECT l.id,l.name,l.qty,l.unit_price,l.manual_reason,l.note,l.barcode,s.created_at,u.name AS seller,c.name AS category
  FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN users u ON u.id=s.user_id JOIN categories c ON c.id=l.category_id
  WHERE s.shop_id=? AND l.manual_reason IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manual_fixes f WHERE f.line_id=l.id) ORDER BY s.created_at`, shop.id);

export function fixManual({ db, shop, user }, b) {
  return db.tx(() => {
    const l = db.get(`SELECT l.* FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE l.id=? AND s.shop_id=? AND l.manual_reason IS NOT NULL`, b.lineId ?? 0, shop.id) ?? fail('missing', 'Manual sale not found', 404);
    if (db.get('SELECT 1 FROM manual_fixes WHERE line_id=?', l.id)) fail('done', 'This one is already matched', 409);
    const p = db.get('SELECT * FROM products WHERE id=? AND shop_id=?', b.productId ?? 0, shop.id) ?? fail('invalid', 'Choose a product');
    db.run('INSERT INTO manual_fixes (line_id,product_id,cost,user_id,at) VALUES (?,?,?,?,?)', l.id, p.id, p.cost * l.qty, user.id, now());
    moveStock(db, shop.id, p.id, -l.qty, 'manual_fix', l.sale_id, user.id);
    let learned = false;
    if (l.barcode && !findByBarcode(db, shop.id, l.barcode)) {
      db.run('INSERT INTO barcodes (shop_id,code,product_id) VALUES (?,?,?)', shop.id, barcodeForms(l.barcode)[0], p.id); learned = true;
    }
    audit(db, shop.id, user.id, 'matched_manual_sale', l.id, { product: p.id });
    alertIfLow(db, shop, p.id);
    return { ok: true, learned };
  });
}

/* ---- Card machine ---- */
export function cardFor({ db, shop, http, cardTiming }, name) {
  const cfg = settings(db, shop.id).card, use = name ?? cfg.provider;
  return { name: use, provider: providers[use], options: { http, ...cardTiming, readerId: cfg.readerId, key: use === 'stripe' ? secret(db, shop.id, 'stripe') : null } };
}
const attemptOptions = (ctx, a) => {
  const c = cardFor(ctx, a.provider);
  return { provider: c.provider, options: { ...c.options, id: a.id, amount: a.amount, ref: a.provider_ref, saveRef: ref => ctx.db.run('UPDATE card_attempts SET provider_ref=? WHERE id=?', ref, a.id) } };
};
/** Save a result. An approved payment stays approved whatever arrives later. */
const settle = ({ db, shop, user }, id, r) => db.tx(() => {
  const before = db.get('SELECT status FROM card_attempts WHERE id=?', id).status;
  if (!['approved', 'declined'].includes(before) && before !== r.status) {
    db.run('UPDATE card_attempts SET status=? WHERE id=?', r.status, id);
    audit(db, shop.id, user.id, 'card_' + r.status, id);
  }
  return { id, status: db.get('SELECT status FROM card_attempts WHERE id=?', id).status, message: r.message };
});
export async function takeCard(ctx, b) {
  const { db, shop, user } = ctx;
  if (!UUID.test(b.id ?? '')) fail('invalid', 'Payment id is missing');
  const amount = int(b.amount, 'Amount', { min: 1 });
  const seen = db.get('SELECT * FROM card_attempts WHERE id=?', b.id);
  if (seen) return seen.shop_id === shop.id ? { id: seen.id, status: seen.status } : fail('invalid', 'Payment id already used');
  const { name } = cardFor(ctx);
  if (name === 'separate') fail('card_unlinked', 'No linked card machine is set up. Use the separate machine.', 409);
  db.run(`INSERT INTO card_attempts (id,shop_id,user_id,amount,status,created_at,provider) VALUES (?,?,?,?,'pending',?,?)`, b.id, shop.id, user.id, amount, now(), name);
  audit(db, shop.id, user.id, 'card_started', b.id, { amount, provider: name });
  const { provider, options } = attemptOptions(ctx, { id: b.id, amount, provider: name });
  let r; try { r = await provider.take(options); } catch { r = { status: 'unknown' }; }
  return settle(ctx, b.id, r);
}
const again = how => async (ctx, id) => {
  const a = ctx.db.get('SELECT * FROM card_attempts WHERE id=? AND shop_id=?', id, ctx.shop.id) ?? fail('missing', 'Payment not found', 404);
  if (['approved', 'declined'].includes(a.status)) return { id, status: a.status };
  const { provider, options } = attemptOptions(ctx, a);
  let r; try { r = await provider[how](options); } catch { r = { status: 'unknown' }; }
  return settle(ctx, id, r);
};
export const lookupCard = again('lookup'), cancelCard = again('cancel');
export function reprint({ db, shop }, id) {
  const { sale, lines, payments } = saleDetail({ db, shop }, id), cfg = settings(db, shop.id);
  if (cfg.printer.mode === 'none') fail('no_printer', 'No receipt printer is set up', 409);
  return { printJob: finishSale(db, shop, cfg, sale, lines, payments, { force: true }) };
}

/* ---- Shifts and the drawer ---- */
export const openShift = ({ db, shop, user }, b) => {
  const float = int(b.float, 'Starting cash');
  if (db.get('SELECT 1 FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id)) fail('open', 'Your shift is already open', 409);
  return { id: Number(db.run('INSERT INTO shifts (shop_id,user_id,opened_at,float_pence) VALUES (?,?,?,?)', shop.id, user.id, now(), float).lastInsertRowid) };
};
export function expectedCash(db, shift) {
  const pay = db.get(`SELECT COALESCE(SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.shift_id=? AND p.method='cash'`, shift.id).t;
  const moved = db.get(`SELECT COALESCE(SUM(CASE kind WHEN 'pay_in' THEN amount WHEN 'no_sale' THEN 0 ELSE -amount END),0) t FROM drawer_events WHERE shift_id=?`, shift.id).t;
  return shift.float_pence + pay + moved;
}
/** The count is entered before the expected figure is shown. */
export function closeShift({ db, shop, user }, b) {
  const counted = int(b.counted, 'Cash counted');
  return db.tx(() => {
    const s = db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id) ?? fail('no_shift', 'You have no open shift', 409);
    const expected = expectedCash(db, s);
    db.run('UPDATE shifts SET closed_at=?, counted=?, expected=? WHERE id=?', now(), counted, expected, s.id);
    audit(db, shop.id, user.id, 'closed_shift', s.id, { counted, expected });
    return { counted, expected, difference: counted - expected };
  });
}
export function drawer({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Reason type', ['no_sale', 'pay_in', 'pay_out', 'safe_drop']);
  const amount = kind === 'no_sale' ? 0 : int(b.amount, 'Amount', { min: 1 });
  const reason = text(b.reason, 'Reason');
  const shift = db.get('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL', user.id) ?? fail('no_shift', 'Start your shift first', 409);
  db.run('INSERT INTO drawer_events (shop_id,user_id,shift_id,kind,amount,reason,at) VALUES (?,?,?,?,?,?,?)', shop.id, user.id, shift.id, kind, amount, reason, now());
  audit(db, shop.id, user.id, 'drawer_opened', kind, { amount, reason });
  const cfg = settings(db, shop.id);
  return { ok: true, printJob: cfg.printer.mode === 'none' ? null : queuePrint(db, shop.id, Buffer.alloc(0), kickBytes(cfg.drawer)), printer: cfg.printer.mode !== 'none' };
}
