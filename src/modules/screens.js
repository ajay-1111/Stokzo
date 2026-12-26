// The screen that faces the customer, when it is a separate tablet or computer. The till sends the basket, and the screen sends back what the customer taps.
import { randomInt } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { fromNow } from '../shared/Clock.js';
import { emailAddress, id, int, oneOf, text } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { sha, token } from '../shared/tokens.js';

const C = config.customerScreen, LABEL = 'screen';
/** Keep what is on a screen encrypted, and read it back. */
const lock = (db, v) => db.vault.lock(JSON.stringify(v), LABEL), open = (db, v) => (v ? JSON.parse(db.vault.unlock(v, LABEL)) : null);
/** Get a number to type into the customer's tablet. It works once, for a few minutes. */
export async function pairScreen({ db, shop, user }) {
  const code = String(randomInt(10_000_000, 100_000_000)), key = await db.insert('INSERT INTO till_screens (shop_id,user_id,code_hash,code_until) VALUES (?,?,?,?)', shop.id, user.id, sha(`screen:${code}`), fromNow({ minutes: C.codeMinutes })); await audit(db, shop.id, user.id, 'screen_paired', key); return { id: key, code, minutes: C.codeMinutes };
}
/** Send the basket to a screen, and collect anything the customer has tapped. Without a basket it only collects. */
export async function showScreen({ db }, b) {
  const s = await db.get('SELECT * FROM till_screens WHERE id=? AND ended_at IS NULL', id(b.id)) ?? fail('missing', 'That screen is no longer connected', 404);
  if (b.show !== undefined) { const v = JSON.stringify(b.show ?? null); if (v.length > C.mostBytes) fail('too_big', 'Too much to show', 413); await db.run('UPDATE till_screens SET show_enc=?,turn=turn+1 WHERE id=?', db.vault.lock(v, LABEL), s.id); }
  if (!s.said_enc) return { joined: !!s.token_hash, said: [] }; return db.tx(async () => { const now = await db.get('SELECT said_enc FROM till_screens WHERE id=? FOR UPDATE', s.id); await db.run('UPDATE till_screens SET said_enc=NULL WHERE id=?', s.id); return { joined: true, said: open(db, now.said_enc) ?? [] }; });
}
/** Every customer screen in this shop. */
export const screens = ({ db }) => db.all('SELECT id,at,seen_at AS "seenAt",token_hash IS NOT NULL AS joined FROM till_screens WHERE ended_at IS NULL AND (token_hash IS NOT NULL OR code_until>now()) ORDER BY id');
/** Disconnect one. It goes blank, and needs a new number. */
export async function endScreen({ db, shop, user }, b) { await db.run('UPDATE till_screens SET ended_at=now(),token_hash=NULL,code_hash=NULL,show_enc=NULL,said_enc=NULL WHERE id=? AND ended_at IS NULL', id(b.id)); await audit(db, shop.id, user.id, 'screen_ended', id(b.id)); return { ok: true }; }

/** A tablet joins with the number from the till. Returns a secret for its cookie, which can do nothing but show the basket. */
export async function joinScreen(db, b, ip) { await limit(db, 'screenCode', ip); const secret = token(), r = await db.get('SELECT screen_join(?,?) AS id', sha(`screen:${String(b.code ?? '').replace(/\D/g, '')}`), sha(secret)); if (!r?.id) fail('wrong', 'That number is not right, or is too old. Get a new one from the till.', 403); return secret; }
/** The kinds of thing a customer can tap, and how each is checked. */
const SAY = {
  /** Something looks wrong with a line. */
  wrong: b => ({ line: int(b.line, 'Line', { max: 999 }) }), /** They want an offer. */ want: b => ({ name: text(b.name, 'Offer', { max: 120 }), productId: id(b.productId) }), /** Their phone number, for points. */ phone: b => ({ phone: text(b.phone, 'Phone', { max: 20 }) }), /** Round up for charity, or not. */ charity: b => ({ yes: b.yes === true }),
  /** How they want the receipt. */
  receipt: b => (b.how === 'email' ? { how: 'email', email: emailAddress(b.email) } : { how: oneOf(b.how, 'Receipt', ['paper', 'none']) }), /** They need somebody. */ help: () => ({}),
};
/** Check one tap from the customer. */
const tapped = v => { const kind = oneOf(v?.say, 'Answer', Object.keys(SAY)); return { say: kind, ...SAY[kind](v) }; };
/** The tablet asks what to show, and says what was tapped. */
export async function watchScreen(db, secret, b) {
  const s = await db.get('SELECT * FROM screen_shop(?)', sha(String(secret ?? ''))) ?? fail('ended', 'This screen has been disconnected', 401);
  return db.as({ org: s.org_id, shop: s.shop_id }, async () => {
    if (b.said) { const v = tapped(b.said); await db.tx(async () => { const r = await db.get('SELECT said_enc FROM till_screens WHERE id=? FOR UPDATE', s.id); await db.run('UPDATE till_screens SET said_enc=?,said_at=now() WHERE id=?', lock(db, [...open(db, r.said_enc) ?? [], v].slice(-10)), s.id); }); }
    const r = await db.get('SELECT turn,show_enc,seen_at FROM till_screens WHERE id=?', s.id); if (!r.seen_at || Date.now() - Date.parse(r.seen_at) > 30_000) await db.run('UPDATE till_screens SET seen_at=now() WHERE id=?', s.id);
    return r.turn === b.turn ? { turn: r.turn } : { turn: r.turn, show: open(db, r.show_enc) };
  });
}
