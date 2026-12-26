// Businesses, their shops, and who can work in which.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { id, text, oneOf, emailAddress } from '../shared/Validator.js';
import { local, addDays } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { sha, token } from '../shared/tokens.js';
import { invite } from './account.js';
import { NATIONS } from './settings.js';
import { legalReady, rememberAccept } from './legal.js';

/** Create a business with its first shop and owner. Returns their ids and the print helper's token. */
export async function createBusiness(db, { org, shop, name, email, nation = config.app.nation, timezone = config.app.timezone }) {
  const agent = token(), r = await db.get('SELECT * FROM business_create(?,?,?,?,?,?,?,?)', org ?? shop, shop, timezone, nation, name, db.vault.fingerprint(email), db.vault.lock(email, 'email'), sha(agent));
  await db.as({ org: r.org_id, shop: r.shop_id }, () => db.run('UPDATE users SET manual_limit=? WHERE id=?', config.till.ownerManualLimit, r.user_id));
  return { orgId: r.org_id, shopId: r.shop_id, ownerId: r.user_id, agent };
}
/** A new business signs itself up, when config app.signup allows it. The answer never says whether an address is already used. */
export async function signUp({ db, appUrl }, b, { ip }) {
  if (!config.app.signup) fail('closed', 'New sign-ups are not open yet', 403);
  await limit(db, 'signup', ip);
  const v = { shop: text(b.shop, 'Shop name', { max: 80 }), name: text(b.name, 'Your name', { max: 80 }), email: emailAddress(b.email), nation: oneOf(b.nation ?? config.app.nation, 'Nation', NATIONS) };
  if (b.agree !== true) fail('agree', 'Read and accept the terms and the privacy notice first');
  try {
    await db.tx(async () => {
      const m = await createBusiness(db, v);
      await db.run(`SELECT set_config('app.org',?,true), set_config('app.shop',?,true)`, String(m.orgId), String(m.shopId));
      await audit(db, m.shopId, m.ownerId, 'business_created', m.orgId); if (legalReady()) await rememberAccept(db, m.orgId, m.shopId, m.ownerId);
      return m;
    }).then(m => db.as({ org: m.orgId, shop: m.shopId }, () => invite({ db, appUrl, shop: { name: v.shop } }, { id: m.ownerId, name: v.name, mail: v.email })));
  } catch (e) { if (e.code !== '23505') throw e; }
  return { ok: true };
}

/** The shops this person can open. */
export const myShops = ({ db, user }) => db.all(`SELECT s.id,s.name FROM shops s WHERE s.active=1 AND (s.id=? OR EXISTS (SELECT 1 FROM shop_access a WHERE a.shop_id=s.id AND a.user_id=?)) ORDER BY s.name`, user.shop_id, user.id);
/** Every shop side by side for today, for an owner with more than one. */
export async function allShops({ db, org, user, shop }) {
  const out = [];
  for (const s of await myShops({ db, user })) {
    const full = await db.get('SELECT * FROM shops WHERE id=?', s.id), day = local(full.timezone).date;
    out.push(await db.as({ org, shop: s.id }, async () => ({ id: s.id, name: s.name, here: s.id === shop.id, ...(await db.get(`SELECT COALESCE(SUM(total) FILTER (WHERE local_date=?),0) AS today, COALESCE(SUM(total) FILTER (WHERE local_date>=?),0) AS week, COUNT(*) FILTER (WHERE local_date=? AND kind='sale') AS sales FROM sales WHERE local_date>=?`, day, addDays(day, -6), day, addDays(day, -6))), working: (await db.get('SELECT COUNT(*) n FROM time_entries WHERE ended_at IS NULL')).n })));
  }
  return out;
}
/** Work in another of your shops. */
export async function openShop({ db, org, user, sid }, b) {
  const s = (await myShops({ db, user })).find(x => x.id === b.id) ?? fail('missing', 'Shop not found', 404);
  await db.run('UPDATE sessions SET shop_id=? WHERE token_hash=?', s.id, sha(sid));
  await db.as({ org, shop: s.id }, () => audit(db, s.id, user.id, 'shop_opened', s.id)); return { ok: true };
}
/** Add another shop to the business. The owner who adds it can open it straight away. */
export async function addShop({ db, org, shop, user }, b) {
  const agent = token(), key = await db.tx(async () => {
    const k = await db.insert('INSERT INTO shops (org_id,name,timezone,nation,vat_number,agent_token_hash) VALUES (?,?,?,?,?,?)', org, text(b.name, 'Shop name', { max: 80 }), shop.timezone, oneOf(b.nation ?? shop.nation, 'Nation', NATIONS), shop.vat_number, sha(agent));
    await db.run('INSERT INTO shop_access (user_id,shop_id,org_id) VALUES (?,?,?)', user.id, k, org);
    await audit(db, shop.id, user.id, 'shop_added', k); return k;
  });
  return { id: key, agent };
}
/** Who from the rest of the business can also work here. */
export const access = ({ db, shop }) => db.all('SELECT u.id,u.name,u.role,s.name AS shop,EXISTS (SELECT 1 FROM shop_access a WHERE a.user_id=u.id AND a.shop_id=?) AS allowed FROM users u JOIN shops s ON s.id=u.shop_id WHERE u.shop_id<>? AND u.active=1 ORDER BY u.name', shop.id, shop.id);
/** Let somebody from another of your shops work here, or stop them. */
export async function setAccess({ db, org, shop, user }, b) {
  const u = await db.get('SELECT id FROM users WHERE id=? AND shop_id<>?', id(b.userId), shop.id) ?? fail('missing', 'Not found', 404);
  if (u.id === user.id && !b.allowed) fail('self', 'You cannot remove your own access', 409);
  if (b.allowed) await db.run('INSERT INTO shop_access (user_id,shop_id,org_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', u.id, shop.id, org);
  else { await db.run('DELETE FROM shop_access WHERE user_id=? AND shop_id=?', u.id, shop.id); await db.run('DELETE FROM sessions WHERE user_id=? AND shop_id=?', u.id, shop.id); }
  await audit(db, shop.id, user.id, 'access_changed', u.id, { allowed: !!b.allowed }); return { ok: true };
}
