// A customer proves their age with their phone. Stokzo keeps only "old enough", and only until the sale is made.
import { randomUUID } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { fromNow, local } from '../shared/Clock.js';
import { list, oneOf, uuid } from '../shared/Validator.js';
import { limit } from '../shared/Guard.js';
import { integration } from './settings.js';

const C = config.digitalId;
/** May this kind of product be sold on a digital proof here, today? */
export const digitalAllowed = (shop, rule, day) => { const from = C.rules[rule]?.[shop.nation]; return !!from && day >= from; };
/** Which kinds a digital proof works for in this shop, for the till. */
export const digitalRules = (shop, provider) => (provider === 'none' ? [] : Object.keys(C.rules).filter(r => digitalAllowed(shop, r, local(shop.timezone).date)));
/** Start a check, and get the link for the customer's phone. */
export async function startId({ db, shop, user, http }, b) {
  await limit(db, 'idCheck', shop.id); const day = local(shop.timezone).date, rules = list((b.rules ?? []).map(rule => ({ rule })), 'What is being sold').map(r => oneOf(r.rule, 'Kind', Object.keys(config.age.rules))); if (!rules.every(r => digitalAllowed(shop, r, day))) fail('digital', 'The law here does not allow a digital proof for this. Ask for a card or passport.', 409);
  const age = Math.max(...rules.map(r => config.age.rules[r].minimum)), i = await integration(db, shop.id, 'idcheck'), key = randomUUID(); let r; try { r = await i.plugin.start({ ...i.options, http }, { id: key, age }); } catch (e) { fail('digital_down', `Digital ID is not working: ${e.message}. Ask for a card or passport.`, 409); }
  await db.run('INSERT INTO id_checks (id,shop_id,user_id,remote,age) VALUES (?,?,?,?,?)', key, shop.id, user.id, db.vault.lock(r.remote, 'id'), age); return { id: key, link: r.link, minutes: C.minutes };
}
/** How a check is going. */
export async function lookId({ db, shop, http }, b, _, q) {
  const c = await db.get('SELECT * FROM id_checks WHERE id=? AND at>?', uuid(q.id), fromNow({ minutes: -C.minutes })) ?? fail('missing', 'That check is too old. Start again.', 404); if (c.status !== 'waiting') return { status: c.status }; const i = await integration(db, shop.id, 'idcheck'); let status = 'waiting'; try { status = await i.plugin.look({ ...i.options, http }, db.vault.unlock(c.remote, 'id'), c.age); } catch { /* ask again in a moment */ }
  if (status !== 'waiting') await db.run(`UPDATE id_checks SET status=?,remote=NULL WHERE id=? AND status='waiting'`, status, c.id); return { status };
}
/** Is there a passed check for this sale? `use` spends it, so one proof never covers two customers. */
export async function idPassed(db, shop, key, rules, day, use) { const minimum = Math.max(...rules.map(r => config.age.rules[r].minimum)); return rules.every(r => digitalAllowed(shop, r, day)) && !!(use ? await db.run(`UPDATE id_checks SET status='used' WHERE id=? AND status='passed' AND age>=? AND at>?`, uuid(key), minimum, fromNow({ minutes: -2 * C.minutes })) : await db.get(`SELECT 1 FROM id_checks WHERE id=? AND status='passed' AND age>=? AND at>?`, uuid(key), minimum, fromNow({ minutes: -2 * C.minutes }))); }
