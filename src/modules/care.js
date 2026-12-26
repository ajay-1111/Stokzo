// Looking after the shop: daily checks, recalls, staff records, and changes in the law.
import { readFileSync } from 'node:fs';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, flag, id, int, oneOf, text } from '../shared/Validator.js';
import { addDays, local, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { addressOf, queueEmail } from './notify.js';
import { settings, keep } from './settings.js';

const C = config.care, LAWS = JSON.parse(readFileSync(new URL('../../config/laws.json', import.meta.url), 'utf8'));
/** Is this a sensible temperature, or empty? */
const degrees = (v, name) => (v === '' || v == null ? null : Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 150 ? Math.round(Number(v) * 10) / 10 : fail('invalid', `${name} should be a temperature, such as 4.5`));
/** Today's checks, with the latest answer to each. */
export async function checks({ db, shop, user }) {
  const today = local(shop.timezone).date; if (!await db.get('SELECT 1 FROM check_items')) for (const s of C.starts) await db.run('INSERT INTO check_items (shop_id,name,part,kind,low,high) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM check_items WHERE name=?)', shop.id, s.name, s.part, s.kind, s.low ?? null, s.high ?? null, s.name);
  const items = await db.all(`SELECT i.id,i.name,i.part,i.kind,i.low::float8,i.high::float8,i.sensor,i.wait_minutes AS wait,r.value::float8,r.ok,r.note,r.at,u.name AS by FROM check_items i LEFT JOIN LATERAL (SELECT * FROM check_results x WHERE x.item_id=i.id AND x.day=? ORDER BY x.id DESC LIMIT 1) r ON true LEFT JOIN users u ON u.id=r.user_id WHERE i.active=1 ORDER BY array_position(ARRAY['open','day','close'],i.part),i.id`, today);
  return { today, items, done: items.filter(i => i.at).length, bad: items.filter(i => i.at && !i.ok).length, past: user.role === 'staff' ? [] : await db.all(`SELECT r.day,r.name,r.value::float8,r.ok,r.note,r.at,u.name AS by FROM check_results r JOIN users u ON u.id=r.user_id WHERE r.day>=? ORDER BY r.id DESC LIMIT ?`, addDays(today, -C.historyDays), config.lists.most) };
}
/** Write down one check. A temperature outside its limits, or a check that failed, needs a note about what was done. */
export async function doCheck({ db, shop, user }, b) {
  const i = await db.get('SELECT id,name,kind,low::float8,high::float8 FROM check_items WHERE id=? AND active=1', id(b.id)) ?? fail('missing', 'Check not found', 404), value = i.kind === 'temperature' ? degrees(b.value, 'Temperature') ?? fail('invalid', 'Type the temperature') : null;
  const ok = i.kind === 'temperature' ? !(value < (i.low ?? -Infinity) || value > (i.high ?? Infinity)) : flag(b.ok), note = text(b.note, 'What you did about it', { max: 300, optional: true }); if (!ok && !note) fail('note_needed', i.kind === 'temperature' ? `That is outside ${i.low} to ${i.high}. Write what you did about it.` : 'Write what was wrong and what you did', 409);
  await db.run('INSERT INTO check_results (shop_id,item_id,name,day,value,ok,note,user_id) VALUES (?,?,?,?,?,?,?,?)', shop.id, i.id, i.name, local(shop.timezone).date, value, ok, note, user.id); await audit(db, shop.id, user.id, ok ? 'check_done' : 'check_failed', i.id, { value }); return { ok };
}
/** Add, change or stop a daily check. */
export async function saveCheck({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Kind', ['tick', 'temperature']), low = kind === 'tick' ? null : degrees(b.low, 'Lowest'), high = kind === 'tick' ? null : degrees(b.high, 'Highest'); if (low != null && high != null && low > high) fail('invalid', 'The lowest should be below the highest');
  const v = [text(b.name, 'Name', { max: 80 }), oneOf(b.part, 'When', ['open', 'day', 'close']), kind, low, high, b.active === false ? 0 : 1, kind === 'temperature' ? text(b.sensor, 'Sensor', { max: 60, optional: true }) : null, int(b.wait ?? 30, 'Minutes before the alarm', { max: 1440 })]; let key = b.id == null ? null : id(b.id);
  if (key != null) { if (!await db.run('UPDATE check_items SET name=?,part=?,kind=?,low=?,high=?,active=?,sensor=?,wait_minutes=? WHERE id=?', ...v, key)) fail('missing', 'Check not found', 404); } else key = await db.insert('INSERT INTO check_items (name,part,kind,low,high,active,sensor,wait_minutes,shop_id) VALUES (?,?,?,?,?,?,?,?,?)', ...v, shop.id);
  await audit(db, shop.id, user.id, 'check_changed', key, { active: v[5] }); return { id: key };
}

/** Recalls in force for this business, as { product id: reason } for this shop's own products. */
export async function recalled(db) {
  const list = await db.all('SELECT id,shop_id,product_id,codes,reason FROM recalls WHERE ended_at IS NULL'); if (!list.length) return new Map();
  const codes = await db.all('SELECT code,product_id,shop_id FROM barcodes WHERE code=ANY(?)', [...new Set(list.flatMap(r => r.codes))]), out = new Map();
  for (const r of list) { out.set(r.product_id, r.reason); for (const c of codes) if (r.codes.includes(c.code)) out.set(c.product_id, r.reason); } return out;
}
/** Every recall, newest first, with how many this shop still has. */
export const recalls = ({ db }) => db.all('SELECT r.id,r.name,r.reason,r.at,r.ended_at AS "endedAt",s.name AS shop,COALESCE((SELECT SUM(l.qty) FROM stock_levels l WHERE l.product_id=r.product_id OR l.product_id IN (SELECT b.product_id FROM barcodes b WHERE b.code=ANY(r.codes))),0) AS stock FROM recalls r JOIN shops s ON s.id=r.shop_id ORDER BY r.ended_at DESC NULLS FIRST,r.id DESC LIMIT 100');
/** Stop an item at every till in the business. */
export async function startRecall({ db, shop, org, user }, b) {
  const p = await db.get('SELECT id,name FROM products WHERE id=?', id(b.productId)) ?? fail('invalid', 'Choose a product'), codes = (await db.all('SELECT code FROM barcodes WHERE product_id=?', p.id)).map(c => c.code); if (await db.get('SELECT 1 FROM recalls WHERE product_id=? AND ended_at IS NULL', p.id)) fail('done', 'That is already stopped', 409);
  return db.tx(async () => { const key = await db.insert('INSERT INTO recalls (org_id,shop_id,product_id,name,codes,reason,user_id) VALUES (?,?,?,?,?,?,?)', org, shop.id, p.id, p.name, codes, text(b.reason, 'Why', { max: 300 }), user.id); await audit(db, shop.id, user.id, 'recall_started', key, { product: p.id }); return { id: key }; });
}
/** Allow it to be sold again. */
export async function endRecall({ db, shop, user }, b) { if (!await db.run('UPDATE recalls SET ended_at=now() WHERE id=? AND ended_at IS NULL', id(b.id))) fail('done', 'That recall is already over', 409); await audit(db, shop.id, user.id, 'recall_ended', id(b.id)); return { ok: true }; }

/** Everybody's training, right to work and licences, and what is about to run out. */
export async function staffRecords({ db, shop }) {
  const today = local(shop.timezone).date, list = (await db.all('SELECT r.id,r.user_id AS "userId",u.name AS person,r.kind,r.name,r.done_on AS "doneOn",r.expires_on AS "expiresOn",r.note_enc FROM staff_records r JOIN users u ON u.id=r.user_id WHERE r.removed_at IS NULL ORDER BY u.name,r.done_on DESC')).map(({ note_enc, ...r }) => ({ ...r, note: note_enc && db.vault.unlock(note_enc, 'staff'), state: !r.expiresOn ? 'fine' : r.expiresOn < today ? 'over' : r.expiresOn <= addDays(today, C.soonDays) ? 'soon' : 'fine' })), team = await db.all('SELECT id,name FROM people WHERE active=1 ORDER BY name');
  return { today, kinds: C.staffKinds, trainingMonths: C.trainingMonths, team, list, without: team.filter(t => !list.some(r => r.userId === t.id && r.kind === 'right_to_work')).map(t => t.name) };
}
/** Add to somebody's file. */
export async function saveStaffRecord({ db, shop, user }, b) {
  const who = await db.get('SELECT id FROM people WHERE id=? AND active=1', id(b.userId)) ?? fail('invalid', 'Choose a person'), note = text(b.note, 'Note', { max: 500, optional: true }), done = date(b.doneOn, 'Date'), until = b.expiresOn ? date(b.expiresOn, 'Runs out') : null; if (until && until < done) fail('invalid', 'It should run out after the day it was done');
  const key = await db.insert('INSERT INTO staff_records (shop_id,user_id,kind,name,done_on,expires_on,note_enc,added_by) VALUES (?,?,?,?,?,?,?,?)', shop.id, who.id, oneOf(b.kind, 'Kind', Object.keys(C.staffKinds)), text(b.name, 'What it was', { max: 120 }), done, until, note && db.vault.lock(note, 'staff'), user.id); await audit(db, shop.id, user.id, 'staff_record_added', key, { person: who.id }); return { id: key };
}
/** Remove one entry from somebody's file. */
export async function dropStaffRecord({ db, shop, user }, b) { if (!await db.run('UPDATE staff_records SET removed_at=now(),note_enc=NULL WHERE id=? AND removed_at IS NULL', id(b.id))) fail('missing', 'Not found', 404); await audit(db, shop.id, user.id, 'staff_record_removed', id(b.id)); return { ok: true }; }

/** Laws for this shop's nation: what is coming, what has started, and what has been dealt with. */
export async function laws({ db, shop }) {
  const today = local(shop.timezone).date, { done } = (await settings(db, shop.id)).laws; return { checked: LAWS.checked, today, list: LAWS.laws.filter(l => l.nations.includes(shop.nation)).map(l => ({ ...l, started: l.from <= today, done: done.includes(l.id) })).sort((a, b) => a.done - b.done || a.from.localeCompare(b.from)) };
}
/** Tick a law as dealt with, or not. */
export async function lawDone({ db, shop, user }, b) {
  const key = oneOf(b.id, 'Law', LAWS.laws.map(l => l.id)); return db.tx(async () => { const { done } = (await settings(db, shop.id)).laws; await keep(db, shop.id, 'laws', { done: flag(b.done) ? [...new Set([...done, key])] : done.filter(d => d !== key) }); await audit(db, shop.id, user.id, flag(b.done) ? 'law_done' : 'law_not_done', key); return { ok: true }; });
}
/** Once a day: tell owners about a law that starts soon, or anything in the staff file about to run out. Each goes out once. */
export async function careReminders(db, shop) {
  const owners = await db.all(`SELECT id,email_enc FROM people WHERE role='owner' AND active=1 AND email_enc IS NOT NULL`), { today, list } = await laws({ db, shop }), send = async (key, title, lead, tips) => { for (const o of owners) await queueEmail(db, shop.id, addressOf(db, o), title, `${lead}\n\n${tips.map(t => `- ${t}`).join('\n')}`, `${key}:${o.id}`, { pic: 'security', shop: shop.name, title, lead, tips: tips.map(t => [t, '']), button: 'Open Stokzo' }); };
  for (const l of list) if (!l.done && !l.started && l.from <= addDays(today, config.laws.tellDays)) await send(`law:${l.id}`, `Starts ${niceDay(l.from)}: ${l.title}`, l.what, l.do);
  for (const r of (await staffRecords({ db, shop })).list) if (r.state === 'soon') await send(`staff:${r.id}`, `Runs out ${niceDay(r.expiresOn)}: ${r.name}`, `${r.person}’s ${C.staffKinds[r.kind].toLowerCase()} needs renewing.`, ['Renew it, then add the new date in Checks and laws.']);
}
