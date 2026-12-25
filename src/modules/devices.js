// The devices Stokzo knows about, for the home page and the "Connect your devices" screen, and finding printers through the print helper.
import { readFileSync } from 'node:fs';
import { payments } from '../integrations/payments.js';
import { audit } from '../shared/AuditTrail.js';
import { now } from '../shared/Clock.js';
import { fail } from '../shared/errors.js';
import { id } from '../shared/Validator.js';
import { settings } from './settings.js';
import { printerProblem } from './printer-check.js';

/** Read one settings file, without its note. */
const readList = name => { const { '//': _, ...list } = JSON.parse(readFileSync(new URL(`../../config/${name}.json`, import.meta.url), 'utf8')); return list; };
const LIST = { ...readList('devices'), ...readList('scales') };
/** Everything in config/devices.json. A card machine whose connection is missing is shown as one that staff type into, never as linked. */
export const devices = () => ({ ...LIST, cards: LIST.cards.map(c => (c.use && payments.has(c.use) ? { ...c, about: payments.get(c.use).about } : { name: c.name })) });

/** Ask the print helper to look for printers on the shop's computer and network. */
export async function findPrinters({ db, shop, user }) {
  await db.run('UPDATE shops SET agent_find_at=?, agent_found=NULL WHERE id=?', now(), shop.id);
  await audit(db, shop.id, user.id, 'printer_search'); return { ok: true };
}
/** Keep what the helper found. Anything that is not a sensible printer is dropped, in case the helper's computer was tampered with. */
export function savePrinters(db, shopId, found) {
  const good = (Array.isArray(found) ? found : []).slice(0, 30).map(p => ({ mode: String(p?.mode), address: String(p?.address ?? ''), port: 9100, name: String(p?.name ?? ''), label: String(p?.label ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 60) })).filter(p => ['network', 'windows', 'cups', 'device'].includes(p.mode) && !printerProblem(p));
  return db.run('UPDATE shops SET agent_find_at=NULL, agent_found=? WHERE id=?', JSON.stringify(good), shopId);
}
/** Hand one print to the till that asked for it, when the printer is plugged into the till itself. Each is handed out once, so a drawer never opens twice. */
export async function takePrint({ db, shop }, key) {
  if ((await settings(db, shop.id)).printer.mode !== 'till') fail('not_here', 'The printer is not plugged into this till', 409);
  const [j] = await db.all(`UPDATE print_jobs SET status='taken' WHERE id=? AND status='queued' AND expires_at>now() RETURNING id,data`, id(Number(key)));
  return j ? { data: Buffer.from(j.data).toString('base64') } : fail('missing', 'That print is too old, or already done', 404);
}
/** Say how a print went. */
export async function printDone({ db }, key, b) {
  await db.run(`UPDATE print_jobs SET status=?, error=?, data=''::bytea WHERE id=? AND status='taken'`, b.ok ? 'printed' : 'failed', b.error ? String(b.error).slice(0, 200) : null, id(Number(key))); return { ok: true };
}
