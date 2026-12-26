// Neighbouring shops that help each other. They may have different owners, so a shop shares only what it posts, and only with groups it has joined by code.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, id, int, oneOf, text } from '../shared/Validator.js';
import { local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { sha } from '../shared/tokens.js';
import { randomInt } from 'node:crypto';
import { moveStock } from './stock.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** The groups this shop is in, with everything still open. */
export async function circles({ db, shop }) {
  const today = local(shop.timezone).date, mine = await db.all('SELECT id,name FROM circles ORDER BY name'), shops = await db.all('SELECT circle_id AS "circleId",shop_id AS "shopId",name,contact FROM circle_shops ORDER BY name');
  const posts = await db.all('SELECT id,circle_id AS "circleId",shop_id AS "shopId",kind,product_id AS "productId",name,qty,price,until,note,at FROM circle_posts WHERE closed_at IS NULL AND until>=? ORDER BY id DESC LIMIT 200', today), replies = await db.all('SELECT post_id AS "postId",shop_id AS "shopId",qty,status FROM circle_replies WHERE post_id=ANY(?)', posts.map(p => p.id)), by = (c, s) => shops.find(x => x.circleId === c && x.shopId === s);
  return { me: shop.id, list: mine.map(c => ({ ...c, shops: shops.filter(s => s.circleId === c.id).map(({ circleId, ...s }) => s), posts: posts.filter(p => p.circleId === c.id).map(p => { const r = replies.filter(x => x.postId === p.id).map(x => ({ ...x, shop: by(c.id, x.shopId)?.name ?? 'A shop that left', contact: by(c.id, x.shopId)?.contact })); return { ...p, shop: by(c.id, p.shopId)?.name ?? 'A shop that left', contact: by(c.id, p.shopId)?.contact, mine: p.shopId === shop.id, replies: r, taken: r.filter(x => x.status !== 'refused').reduce((t, x) => t + x.qty, 0) }; }) })) };
}
/** Start a group. The code is shown once, to share with the shops you trust. */
export async function makeCircle({ db, shop, user }, b) {
  await limit(db, 'circle', shop.id); const code = Array.from({ length: config.circles.codeLength }, () => LETTERS[randomInt(LETTERS.length)]).join(''), r = await db.get('SELECT circle_make(?,?,?,?) AS id', text(b.name, 'Group name', { max: 60 }), sha(code), text(b.shopName ?? shop.name, 'Your shop’s name', { max: 80 }), text(b.contact, 'How they can reach you', { max: 120 })); await audit(db, shop.id, user.id, 'group_made', r.id); return { id: r.id, code };
}
/** Join a group with its code. */
export async function joinCircle({ db, shop, user }, b) {
  await limit(db, 'circle', shop.id); const r = await db.get('SELECT circle_join(?,?,?) AS id', sha(text(b.code, 'Code', { max: 30 }).toUpperCase().replace(/[^A-Z0-9]/g, '')), text(b.shopName ?? shop.name, 'Your shop’s name', { max: 80 }), text(b.contact, 'How they can reach you', { max: 120 })); if (!r?.id) fail('wrong', 'That code is not right', 403); await audit(db, shop.id, user.id, 'group_joined', r.id); return { id: r.id };
}
/** Leave a group. What you posted there is closed. */
export async function leaveCircle({ db, shop, user }, b) { return db.tx(async () => { await db.run('UPDATE circle_posts SET closed_at=now() WHERE circle_id=? AND shop_id=? AND closed_at IS NULL', id(b.id), shop.id); if (!await db.run('DELETE FROM circle_shops WHERE circle_id=? AND shop_id=?', id(b.id), shop.id)) fail('missing', 'Not found', 404); await audit(db, shop.id, user.id, 'group_left', id(b.id)); return { ok: true }; }); }
/** Offer spare stock, or start an order together. For a joint order, the number is what the supplier needs in all. */
export async function postCircle({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Kind', ['spare', 'bulk']), until = date(b.until, 'Until'); if (until < local(shop.timezone).date) fail('invalid', 'That date has passed'); if (!await db.get('SELECT 1 FROM circles WHERE id=?', id(b.circleId))) fail('missing', 'Join the group first', 404);
  const p = b.productId ? await db.get('SELECT p.id,p.name,p.sold_by,l.qty FROM products p LEFT JOIN stock_levels l ON l.product_id=p.id WHERE p.id=?', id(b.productId)) ?? fail('invalid', 'Choose a product') : null, qty = int(b.qty, 'How many', { min: 1, max: 99999 }); if (p?.sold_by === 'weight') fail('invalid', 'Things sold by weight cannot be shared here', 409); if (kind === 'spare' && (!p || (p.qty ?? 0) < qty)) fail('invalid', p ? `You have ${p.qty ?? 0}` : 'Choose a product', 409);
  const key = await db.insert('INSERT INTO circle_posts (circle_id,shop_id,kind,product_id,name,qty,price,until,note) VALUES (?,?,?,?,?,?,?,?,?)', id(b.circleId), shop.id, kind, p?.id ?? null, text(b.name || p?.name, 'What it is', { max: 80 }), qty, int(b.price, 'Price each'), until, text(b.note, 'Note', { max: 200, optional: true })); await audit(db, shop.id, user.id, 'group_post', key, { kind, qty }); return { id: key };
}
/** Ask for some, or join an order. Asking again changes the number until the other shop answers. */
export async function replyCircle({ db, shop, user }, b) {
  const p = await db.get('SELECT * FROM circle_posts WHERE id=? AND closed_at IS NULL', id(b.postId)) ?? fail('missing', 'That has closed', 404), qty = int(b.qty, 'How many', { min: 1, max: 99999 }); if (p.shop_id === shop.id && p.kind === 'spare') fail('invalid', 'That is your own', 409); if (p.kind === 'spare' && qty > p.qty) fail('invalid', `They have ${p.qty}`, 409);
  const old = await db.get('SELECT status FROM circle_replies WHERE post_id=? AND shop_id=?', p.id, shop.id); if (old && old.status !== 'asked') fail('done', 'They have already answered', 409); if (old) await db.run('UPDATE circle_replies SET qty=?,at=now() WHERE post_id=? AND shop_id=?', qty, p.id, shop.id); else await db.run('INSERT INTO circle_replies (post_id,shop_id,qty) VALUES (?,?,?)', p.id, shop.id, qty); await audit(db, shop.id, user.id, 'group_reply', p.id, { qty }); return { ok: true };
}
/** Answer somebody who asked. Handing spare stock over takes it out of your stock. */
export async function answerCircle({ db, shop, user }, b) {
  const status = oneOf(b.status, 'Answer', ['agreed', 'done', 'refused']);
  return db.tx(async () => {
    const p = await db.get('SELECT * FROM circle_posts WHERE id=? AND shop_id=? FOR UPDATE', id(b.postId), shop.id) ?? fail('missing', 'Not found', 404), r = await db.get('SELECT * FROM circle_replies WHERE post_id=? AND shop_id=? FOR UPDATE', p.id, id(b.shopId)) ?? fail('missing', 'Not found', 404); if (['done', 'refused'].includes(r.status)) fail('done', 'That is already finished', 409);
    await db.run('UPDATE circle_replies SET status=? WHERE post_id=? AND shop_id=?', status, p.id, r.shop_id); if (status === 'done' && p.kind === 'spare') { await moveStock(db, shop.id, [{ productId: p.product_id, qty: -r.qty }], 'transfer_out', `group ${p.id}`, user.id); await db.run('UPDATE circle_posts SET qty=GREATEST(1,qty-?),closed_at=CASE WHEN qty<=? THEN now() END WHERE id=?', r.qty, r.qty, p.id); }
    await audit(db, shop.id, user.id, 'group_answer', p.id, { status, qty: r.qty }); return { ok: true };
  });
}
/** Close something you posted. */
export async function closePost({ db }, b) { if (!await db.run('UPDATE circle_posts SET closed_at=now() WHERE id=? AND shop_id=app_shop() AND closed_at IS NULL', id(b.id))) fail('missing', 'Not found', 404); return { ok: true }; }
