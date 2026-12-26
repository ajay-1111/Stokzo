// Thermometers that report by themselves. An alarm goes out before the stock is lost, and again when all is well.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { moment, text } from '../shared/Validator.js';
import { fromNow, local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { addressOf, queueAlert, queueEmail } from './notify.js';
import { tellPhones } from './push.js';

const C = config.sensors;
/** Tell the managers and owners, on their phones, by email and by text where that is set up. */
async function ring(ctx, title, body, key, urgent = false) {
  const { db, shop } = ctx; await tellPhones(ctx, 'fridge', { title, body, view: 'care' }, key); if (urgent) await queueAlert(ctx, `${title}. ${body}`, key);
  for (const o of await db.all(`SELECT id,email_enc FROM people WHERE role IN ('owner','manager') AND active=1 AND email_enc IS NOT NULL`)) await queueEmail(db, shop.id, addressOf(db, o), title, body, `${key}:${o.id}`, { pic: 'warning', shop: shop.name, title, lead: body, button: 'Open Stokzo' });
}
/** Is this outside what the owner chose? */
const outside = (i, v) => (i.low != null && v < i.low) || (i.high != null && v > i.high);
/** One reading from a sensor. The alarm waits a while, because a door is often open for a few minutes. */
export async function reading(ctx, b) {
  const { db, shop } = ctx, value = Math.round(Number(b.value) * 10) / 10, name = text(b.sensor, 'Sensor', { max: 60 }), at = b.at ? moment(b.at) : new Date().toISOString(); if (b.value === '' || b.value == null || !Number.isFinite(value) || value < C.lowest || value > C.highest) fail('invalid', `A temperature should be from ${C.lowest} to ${C.highest}`); if (Date.parse(at) > Date.now() + 3e5) fail('invalid', 'That reading is from the future');
  return db.tx(async () => {
    const i = await db.get('SELECT id,name,low::float8,high::float8,wait_minutes,last_at,out_since,told_at,quiet_told FROM check_items WHERE lower(sensor)=lower(?) AND active=1 FOR UPDATE', name) ?? fail('missing', `No fridge uses a sensor called "${name}". Add it in Checks.`, 404); await db.run('INSERT INTO sensor_readings (shop_id,item_id,value,at) VALUES (?,?,?,?)', shop.id, i.id, value, at);
    if (i.last_at && at < i.last_at) return { ok: true, late: true }; // an old one that has only just arrived never moves the alarm
    const bad = outside(i, value), since = bad ? i.out_since ?? at : null, ring = bad && !i.told_at && Date.parse(at) - Date.parse(since) >= i.wait_minutes * 6e4; await db.run('UPDATE check_items SET last_value=?,last_at=?,out_since=?,told_at=?,quiet_told=false WHERE id=?', value, at, since, ring ? at : bad ? i.told_at : null, i.id);
    if (ring) { await ring(ctx, `${i.name} is ${value}°C`, `It should be ${i.low ?? 'any'} to ${i.high ?? 'any'}°C, and has been outside that since ${local(shop.timezone, since).time}. Check the door and the plug, and move the stock if it does not recover.`, `fridge:${i.id}:${since}`, true); await audit(db, shop.id, null, 'fridge_alarm', i.id, { value, since }); }
    if (!bad && i.told_at) { await ring(ctx, `${i.name} is back to normal`, `It is ${value}°C now. It was outside its limits from ${local(shop.timezone, i.out_since).time} to ${local(shop.timezone, at).time}. Check the food before you sell it.`, `fridge:${i.id}:${i.out_since}:over`); await audit(db, shop.id, null, 'fridge_recovered', i.id, { value, since: i.out_since }); } return { ok: true, outside: bad };
  });
}
/** Say so when a sensor has stopped sending, because silence can hide a power cut. */
export async function quietSensors(ctx) { const { db } = ctx; for (const i of await db.all('UPDATE check_items SET quiet_told=true WHERE active=1 AND sensor IS NOT NULL AND NOT quiet_told AND last_at IS NOT NULL AND last_at<? RETURNING id,name,last_at', fromNow({ minutes: -C.quietMinutes }))) await ring(ctx, `${i.name}: no reading`, `Its sensor has not been heard from since ${local(ctx.shop.timezone, i.last_at).time}. Check the power, the battery and the internet.`, `quiet:${i.id}:${i.last_at}`, true); }
/** Each sensor with its latest reading, and the last week by the hour. */
export async function sensors({ db }) {
  const list = await db.all('SELECT id,name,sensor,low::float8,high::float8,wait_minutes AS wait,last_value::float8 AS value,last_at AS at,out_since AS "outSince",told_at IS NOT NULL AS ringing FROM check_items WHERE active=1 AND sensor IS NOT NULL ORDER BY id'), rows = await db.all(`SELECT item_id AS id,date_trunc('hour',at) AS at,min(value)::float8 AS low,max(value)::float8 AS high FROM sensor_readings WHERE at>? GROUP BY 1,2 ORDER BY 2`, fromNow({ days: -C.graphDays }));
  return { quietMinutes: C.quietMinutes, list: list.map(i => ({ ...i, quiet: !i.at || Date.now() - Date.parse(i.at) > C.quietMinutes * 6e4, outside: i.at != null && outside(i, i.value), hours: rows.filter(r => r.id === i.id).map(({ id, ...r }) => r) })) };
}
