// The silent help PIN. Somebody in danger types it where a PIN or a barcode goes. The till carries on as normal, and the owner is told at once.
// It is not a replacement for calling 999.
import { readFileSync } from 'node:fs';
import { fail } from '../shared/errors.js';
import { local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard } from '../shared/Guard.js';
import { addressOf, queueAlert, queueEmail } from './notify.js';
import { goodPin } from './account.js';
import { tellPhones } from './push.js';

const LANGUAGES = JSON.parse(readFileSync(new URL('../../shared/languages/names.json', import.meta.url), 'utf8'));
/** Choose your own help PIN, or remove it. */
export async function setHelpPin({ db, shop, user, person }, b) {
  await Guard.password(db, user, b.password); const pin = b.pin ? goodPin(b.pin, 'staff') : null; if (pin && person.pin_hash && await db.vault.check(pin, person.pin_hash)) fail('same', 'It must be different from your usual PIN', 409);
  await db.run('UPDATE users SET help_hash=? WHERE id=?', pin && await db.vault.hash(pin, 'pin'), user.id); await audit(db, shop.id, user.id, pin ? 'help_pin_set' : 'help_pin_removed'); return { ok: true };
}
/** The words somebody wants to see. It follows them to every till. */
export async function setLanguage({ db, person }, b) { if (!LANGUAGES[b.lang]) fail('input', 'Choose a language from the list'); await db.run('UPDATE users SET lang=? WHERE id=?', b.lang, person.id); return { ok: true }; }
/** Tell every owner, by email and by text message where that is set up. The words never appear on the till. */
async function callForHelp(db, shop, who) {
  const at = local(shop.timezone), line = `${who.name} may be in danger at ${shop.name}. They used their help PIN at ${at.time}. Call the shop, look at the cameras, and call 999 if you are worried.`, key = `help:${who.id}:${at.date}:${at.time}`;
  for (const o of await db.all(`SELECT id,email_enc FROM people WHERE role IN ('owner','manager') AND active=1 AND id<>? AND email_enc IS NOT NULL`, who.id)) await queueEmail(db, shop.id, addressOf(db, o), `Help needed at ${shop.name}`, line, `${key}:${o.id}`, { pic: 'security', shop: shop.name, title: 'Somebody may need help', lead: line, stats: [['Who', who.name], ['When', at.time]], button: 'Open Stokzo' });
  await tellPhones({ db, shop }, 'help', { title: 'Somebody may need help', body: line, view: 'dashboard' }, key, { not: who.id }); await queueAlert({ db, shop }, line, key); await audit(db, shop.id, who.id, 'help_called');
}
/** Is this somebody's help PIN? If so, quietly call for help. */
export async function wasHelpPin(db, shop, who, pin) { if (!who.help_hash || !await db.vault.check(String(pin ?? ''), who.help_hash)) return false; await callForHelp(db, shop, who); return true; }
/** A short number typed at the till that is not a product. The answer is always the same, so nobody watching can tell. */
export async function quietCheck({ db, shop, person }, b) { if (person.help_hash && /^\d{4,8}$/.test(b.typed ?? '')) { await Guard.limit(db, 'helpPin', person.id); await wasHelpPin(db, shop, person, b.typed); } return { ok: true }; }
/** Calls for help in the last day, for the owner's Today screen. */
export const helpCalls = db => db.all(`SELECT a.at,u.name FROM audit_log a JOIN users u ON u.id=a.user_id WHERE a.action='help_called' AND a.at>now()-interval '1 day' ORDER BY a.id DESC`);
