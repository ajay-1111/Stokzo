// Gift cards. The money is owed to the customer until it is spent, so selling one is not a sale and carries no VAT. Spending one pays for a sale like cash does.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { int, id, text } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { local, addMonths } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { settings } from './settings.js';

const C = config.gifts;
/** A gift card number in one shape. Long enough that it cannot be guessed. */
export const giftCode = v => { const c = text(v, 'Gift card number', { max: 60 }).replace(/[\s-]/g, '').toUpperCase(); return /^[A-Z0-9]{12,40}$/.test(c) ? c : fail('invalid', 'That is not a gift card number'); };
/** Find a card and hold it, so two tills cannot spend the same money. */
const hold = (db, code) => db.get('SELECT * FROM gift_cards WHERE code_hash=ANY(?) FOR UPDATE', db.vault.fingerprints(code));
/** Why a card cannot be used today, or null. */
const trouble = (g, today) => (!g ? 'That gift card has not been sold yet' : g.blocked_at ? 'This gift card has been stopped' : g.expires_on < today ? `This gift card ran out on ${g.expires_on}` : null);
/** Change a balance and write down why. */
async function moveGift({ db, shop, org, user }, giftId, amount, reason, saleId = null) {
  await db.run('UPDATE gift_cards SET balance=balance+? WHERE id=?', amount, giftId);
  await db.run('INSERT INTO gift_moves (org_id,gift_id,shop_id,sale_id,amount,reason,user_id) VALUES (?,?,?,?,?,?,?)', org, giftId, shop.id, saleId, amount, reason, user.id);
}

/** What is left on a card. Guessing is slowed down. */
export async function checkGift({ db, shop, user }, b) {
  await limit(db, 'gift', user.id); const g = await db.get('SELECT * FROM gift_cards WHERE code_hash=ANY(?)', db.vault.fingerprints(giftCode(b.code)));
  return g ? { sold: true, last4: g.last4, balance: g.balance, expiresOn: g.expires_on, problem: trouble(g, local(shop.timezone).date) } : { sold: false };
}
/** Is this card ready to be sold or topped up for this much? Returns the name for the receipt. */
export async function checkGiftSale({ db, shop }, code, amount, today) {
  if (!(await settings(db, shop.id)).gifts.on) fail('off', 'Gift cards are not switched on in this shop', 409);
  int(amount, 'Gift card amount', { min: C.min, max: C.max }); const g = await db.get('SELECT * FROM gift_cards WHERE code_hash=ANY(?)', db.vault.fingerprints(code)), bad = g && trouble(g, today); if (bad) fail('gift', bad, 409);
  if (g && g.balance + amount > C.max) fail('gift', `A gift card can hold up to ${gbp(C.max)}`, 409);
  return `Gift card ${code.slice(-4)}${g ? ' top-up' : ''}`;
}
/** Put money on a card as part of a sale. A new number starts a new card. Returns the card. */
export async function loadGift(ctx, code, amount, saleId, today) {
  const { db, shop, org } = ctx, months = (await settings(db, shop.id)).gifts.months, until = addMonths(today, months); let g = await hold(db, code);
  if (g) await db.run('UPDATE gift_cards SET expires_on=GREATEST(expires_on,?::date) WHERE id=?', until, g.id);
  else g = await db.get('INSERT INTO gift_cards (org_id,shop_id,code_hash,last4,balance,expires_on) VALUES (?,?,?,?,0,?) RETURNING *', org, shop.id, db.vault.fingerprint(code), code.slice(-4), until);
  await moveGift(ctx, g.id, amount, g.balance ? 'topped_up' : 'sold', saleId); return db.get('SELECT * FROM gift_cards WHERE id=?', g.id);
}
/** Check that a card can pay this much, and hold it until the sale is saved. */
export async function holdGift({ db }, code, amount, today) {
  const g = await hold(db, code), bad = trouble(g, today); if (bad) fail('gift', bad, 409);
  if (g.balance < amount) fail('gift', `There is only ${gbp(g.balance)} left on this gift card`, 409); return g;
}
/** Take the money off the card. */
export const spendGift = (ctx, giftId, amount, saleId) => moveGift(ctx, giftId, -amount, 'spent', saleId);
/** Give money back to the card that paid. Called first to check, then with the refund's number and the `credit` to add. Returns the card. */
export async function refundGift(ctx, originalId, amount, saleId, credit) {
  const { db } = ctx, paid = await db.get(`SELECT gift_id, SUM(amount) t FROM payments WHERE sale_id=? AND method='gift' GROUP BY gift_id ORDER BY 2 DESC LIMIT 1`, originalId) ?? fail('invalid', 'This sale was not paid with a gift card');
  const back = (await db.get(`SELECT COALESCE(-SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.refund_of=? AND p.method='gift' AND p.gift_id=?`, originalId, paid.gift_id)).t;
  if (!saleId && amount > paid.t - back) fail('invalid', `Only ${gbp(paid.t - back)} of this sale was paid with that gift card`, 409);
  await db.get('SELECT 1 FROM gift_cards WHERE id=? FOR UPDATE', paid.gift_id); if (saleId) await moveGift(ctx, paid.gift_id, credit, 'refund', saleId); return paid.gift_id;
}
/** Take back a gift card sold by mistake. Only money still on it can be taken back. */
export async function takeBackGift(ctx, giftId, amount, saleId) {
  const g = await ctx.db.get('SELECT * FROM gift_cards WHERE id=? FOR UPDATE', giftId); if (g.balance < amount) fail('gift', `Some of it has been spent. Only ${gbp(g.balance)} is left.`, 409);
  if (saleId) await moveGift(ctx, giftId, -amount, 'taken_back', saleId);
}
/** Every card, and how much is owed on them. */
export async function gifts({ db, shop }) {
  const t = await db.get('SELECT COUNT(*) n, COALESCE(SUM(balance),0) owed FROM gift_cards WHERE balance>0 AND blocked_at IS NULL AND expires_on>=?', local(shop.timezone).date);
  return { ...(await settings(db, shop.id)).gifts, count: t.n, owed: t.owed, list: await db.all('SELECT g.id,g.last4,g.balance,g.sold_at AS "soldAt",g.expires_on AS "expiresOn",g.blocked_at IS NOT NULL AS blocked,s.name AS shop FROM gift_cards g JOIN shops s ON s.id=g.shop_id ORDER BY g.id DESC LIMIT ?', config.lists.most) };
}
/** What has happened to one card. */
export const giftHistory = ({ db }, b, _, q) => db.all('SELECT m.at,m.amount,m.reason,u.name FROM gift_moves m LEFT JOIN users u ON u.id=m.user_id WHERE m.gift_id=? ORDER BY m.id DESC LIMIT ?', id(Number(q.id)), config.lists.most);
/** Stop a lost or stolen card, or let it be used again. */
export async function blockGift({ db, shop, user }, b) {
  const on = b.blocked === true; if (!await db.run('UPDATE gift_cards SET blocked_at=? WHERE id=?', on ? new Date().toISOString() : null, id(b.id))) fail('missing', 'Gift card not found', 404);
  await audit(db, shop.id, user.id, on ? 'gift_card_stopped' : 'gift_card_allowed', id(b.id)); return { ok: true };
}
