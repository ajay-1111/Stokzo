// Loyalty: customers who chose to join, their points, and everything the law lets them ask for.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { int, id, text, emailAddress, flag } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard, limit } from '../shared/Guard.js';
import { now } from '../shared/Clock.js';
import { settings } from './settings.js';

/** The label that ties encrypted details to their place. */
const LABEL = 'customer';
/** A phone number in one shape, so +44 7700 900123 and 07700 900123 match. */
const phone = v => { const d = String(v ?? '').replace(/[^\d+]/g, '').replace(/^(\+44|0044)0?/, '0'); return !d ? null : /^\+?\d{9,15}$/.test(d) ? d : fail('invalid', 'Phone number is not valid'); };
/** A loyalty card number in one shape. */
const card = v => { const c = text(v, 'Card number', { max: 40, optional: true })?.replace(/\s/g, '').toUpperCase() ?? null; return c && !/^[A-Z0-9-]{8,40}$/.test(c) ? fail('invalid', 'That card number is not valid') : c; };
/** Open an encrypted detail. */
const open = (db, v) => v && db.vault.unlock(v, LABEL);
/** What the till may see: a first name and the points. Never contact details. */
const brief = (db, c) => ({ id: c.id, name: (open(db, c.name_enc) ?? 'Customer').split(' ')[0], points: c.points, email: !!c.email_enc, receipts: c.receipts });
/** Loyalty settings, or stop if the shop has not switched it on. */
async function scheme(db, shop) { const s = (await settings(db, shop.id)).loyalty; return s.on ? s : fail('off', 'Loyalty points are not switched on in this shop', 409); }

/** Find a customer by their whole phone number, email or card. Part of one never matches, so nobody can go looking through the list. */
export async function findCustomer({ db, shop, user }, b) {
  await scheme(db, shop); await limit(db, 'customer', user.id);
  const q = text(b.q, 'Phone, email or card', { max: 254 }).toLowerCase(), digits = q.replace(/[^\d+]/g, ''), tries = [['email_hash', q], ['card_hash', q.replace(/\s/g, '')], ...(digits.length > 8 ? [['phone_hash', phone(digits)]] : [])];
  for (const [col, v] of tries) { const c = await db.get(`SELECT * FROM customers WHERE ${col}=ANY(?) AND erased_at IS NULL`, db.vault.fingerprints(v)); if (c) return brief(db, c); }
  return { id: null };
}
/** Add somebody who wants to join, or change their details. They have to say yes themselves. */
export async function saveCustomer({ db, shop, org, user }, b) {
  await scheme(db, shop); const key = b.id == null ? null : id(b.id); if (!key && !flag(b.agreed)) fail('agree', 'Ask them first. They need to say yes to joining.', 409);
  if (key && user.role === 'staff') fail('not_allowed', 'A manager can change these details', 403);
  const name = text(b.name, 'Name', { max: 80 }), email = emailAddress(b.email, { optional: true }), tel = phone(b.phone), no = card(b.card); if (!email && !tel && !no) fail('invalid', 'Add a phone number, an email or a card, so they can be found again');
  if (flag(b.receipts) && !email) fail('invalid', 'Add an email address to send receipts to');
  const lock = v => v && db.vault.lock(v, LABEL), print = v => v && db.vault.fingerprint(v), v = [lock(name), lock(email), lock(tel), print(email), print(tel), print(no), flag(b.receipts)];
  try {
    return await db.tx(async () => {
      const had = key && (await db.get('SELECT * FROM customers WHERE id=? AND erased_at IS NULL FOR UPDATE', key) ?? fail('missing', 'Customer not found', 404)); if (had && !no) v[5] = had.card_hash;
      const c = key ? await db.get('UPDATE customers SET name_enc=?,email_enc=?,phone_enc=?,email_hash=?,phone_hash=?,card_hash=?,receipts=? WHERE id=? RETURNING *', ...v, key)
        : await db.get('INSERT INTO customers (name_enc,email_enc,phone_enc,email_hash,phone_hash,card_hash,receipts,org_id,shop_id) VALUES (?,?,?,?,?,?,?,?,?) RETURNING *', ...v, org, shop.id);
      await audit(db, shop.id, user.id, key ? 'customer_changed' : 'customer_joined', c.id); return brief(db, c);
    });
  } catch (e) { if (e.code === '23505') fail('exists', 'Somebody has already joined with that phone, email or card', 409); throw e; }
}
/** The customers seen most recently, for managers. */
export async function customers({ db, shop }) {
  const s = (await settings(db, shop.id)).loyalty, all = await db.get('SELECT COUNT(*) n, COALESCE(SUM(points),0) points FROM customers WHERE erased_at IS NULL');
  const rows = await db.all('SELECT * FROM customers WHERE erased_at IS NULL ORDER BY seen_at DESC LIMIT ?', config.lists.most);
  return { ...s, count: all.n, owed: all.points * s.worth, list: rows.map(c => ({ id: c.id, name: open(db, c.name_enc), email: open(db, c.email_enc), phone: open(db, c.phone_enc), card: !!c.card_hash, receipts: c.receipts, points: c.points, joinedAt: c.joined_at, seenAt: c.seen_at })) };
}
/** Add points to a balance, and write down why. */
export async function movePoints({ db, shop, org, user }, customerId, points, reason, { saleId = null, note = null } = {}) {
  if (!points) return;
  await db.run('INSERT INTO point_moves (org_id,customer_id,shop_id,sale_id,points,reason,note,user_id) VALUES (?,?,?,?,?,?,?,?)', org, customerId, shop.id, saleId, points, reason, note, user.id);
  await db.run('UPDATE customers SET points=points+?,seen_at=now() WHERE id=?', points, customerId);
}
/** A manager puts a balance right, with a reason. */
export async function adjustPoints(ctx, b) {
  const { db, shop, user } = ctx, points = int(b.points, 'Points', { min: -1_000_000, max: 1_000_000 }), note = text(b.note, 'Reason'); if (!points) fail('invalid', 'Enter how many points');
  return db.tx(async () => {
    const c = await db.get('SELECT * FROM customers WHERE id=? AND erased_at IS NULL FOR UPDATE', id(b.id)) ?? fail('missing', 'Customer not found', 404); if (c.points + points < 0) fail('invalid', `They only have ${c.points} points`);
    await movePoints(ctx, c.id, points, 'adjusted', { note }); await audit(db, shop.id, user.id, 'points_adjusted', c.id, { points, note }); return { points: c.points + points };
  });
}
/** Everything held about one customer, for them to have a copy. */
export async function customerData({ db, shop, user }, b, key) {
  const c = await db.get('SELECT * FROM customers WHERE id=? AND erased_at IS NULL', id(Number(key))) ?? fail('missing', 'Customer not found', 404); await audit(db, shop.id, user.id, 'customer_data_copied', c.id);
  const data = { made: now(), about: { name: open(db, c.name_enc), email: open(db, c.email_enc), phone: open(db, c.phone_enc), hasCard: !!c.card_hash, receiptsByEmail: c.receipts, points: c.points, joined: c.joined_at, lastSeen: c.seen_at },
    points: await db.all('SELECT at,points,reason,note FROM point_moves WHERE customer_id=? ORDER BY id', c.id), purchases: await db.all('SELECT s.created_at AS at,s.kind,l.name,l.qty,l.grams,l.line_total AS pence FROM sales s JOIN sale_lines l ON l.sale_id=s.id WHERE s.customer_id=? ORDER BY s.created_at,l.id', c.id) };
  return { raw: JSON.stringify(data, null, 2), type: 'application/json; charset=utf-8', name: `customer-${c.id}.json` };
}
/** Remove a customer's details for good. Their sales stay, without a name, because tax records must be whole. */
export async function eraseCustomer(ctx, b) {
  const { db, shop, user } = ctx; await Guard.password(db, user, b.password);
  return db.tx(async () => {
    const c = await db.get('SELECT * FROM customers WHERE id=? AND erased_at IS NULL FOR UPDATE', id(b.id)) ?? fail('missing', 'Customer not found', 404); await movePoints(ctx, c.id, -c.points, 'expired');
    await db.run('UPDATE customers SET name_enc=NULL,email_enc=NULL,phone_enc=NULL,email_hash=NULL,phone_hash=NULL,card_hash=NULL,receipts=false,erased_at=now() WHERE id=?', c.id);
    await audit(db, shop.id, user.id, 'customer_erased', c.id); return { ok: true };
  });
}
/** A customer's email address, for a receipt they asked for. */
export async function emailOf(db, customerId) { const c = customerId && await db.get('SELECT email_enc FROM customers WHERE id=? AND erased_at IS NULL', customerId); return c ? open(db, c.email_enc) : null; }
