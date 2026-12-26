// Alerts on somebody's phone or computer, even when Stokzo is closed. They go through the phone maker's own service, encrypted so that only that phone can read them.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { text } from '../shared/Validator.js';
import { sha } from '../shared/tokens.js';
import { now } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { SafeHttp } from '../shared/SafeHttp.js';

const C = config.push, KEY = 'push_key';
/** What somebody can be told about, and the lowest role that may choose it. */
export const PUSH_KINDS = {
  help: ['Somebody uses their help PIN', 2], fridge: ['A fridge or freezer is too warm or too cold', 2], low: ['Something important is running out', 2], refund: ['A large refund', 3], drawer: ['The drawer is opened without a sale', 3], short: ['A drawer is counted short', 3],
  order: ['A new online order comes in', 1], rota: ['My shifts, hours or holidays change', 1], bill: ['Something about my Stokzo plan', 3],
};
const RANK = { staff: 1, manager: 2, owner: 3 };
/** Our own key for signing alerts. It is made the first time it is needed, and kept encrypted. */
async function ourKey(db) {
  const read = async () => { const r = await db.get('SELECT value FROM system_state WHERE key=?', KEY); return r && JSON.parse(db.vault.unlock(r.value, KEY)); }, had = await read(); if (had) return had;
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }); await db.run('INSERT INTO system_state (key,value) VALUES (?,?) ON CONFLICT (key) DO NOTHING', KEY, db.vault.lock(JSON.stringify(jwk), KEY)); return read();
}
/** The public half, in the shape browsers want. */
const publicKey = k => Buffer.concat([Buffer.from([4]), Buffer.from(k.x, 'base64url'), Buffer.from(k.y, 'base64url')]).toString('base64url');
/** Encrypt a message for one phone (RFC 8291). `made` lets a test use a fixed key and salt. */
export function sealFor(phone, message, made = {}) {
  const ours = createECDH('prime256v1'); if (made.key) ours.setPrivateKey(made.key); else ours.generateKeys(); const theirs = Buffer.from(phone.p256dh, 'base64url'), mine = ours.getPublicKey(), salt = made.salt ?? randomBytes(16);
  const secret = Buffer.from(hkdfSync('sha256', ours.computeSecret(theirs), Buffer.from(phone.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32)), part = (use, n) => Buffer.from(hkdfSync('sha256', secret, salt, `Content-Encoding: ${use}\0`, n));
  const c = createCipheriv('aes-128-gcm', part('aes128gcm', 16), part('nonce', 12)), size = Buffer.alloc(4); size.writeUInt32BE(4096); return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, c.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}
/** A short pass that proves the alert came from us. */
function pass(k, address, appUrl) { const part = v => Buffer.from(JSON.stringify(v)).toString('base64url'), words = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(address).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: config.company.email ? `mailto:${config.company.email}` : appUrl })}`; return `${words}.${sign('sha256', Buffer.from(words), { key: createPrivateKey({ key: k, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`; }

/** Send one alert to one phone. A phone that no longer wants them is forgotten. */
export async function sendPush(db, { deviceId, title, body, view = '' }, { appUrl, http = SafeHttp.request }) {
  const d = await db.get('SELECT * FROM push_devices WHERE id=?', deviceId); if (!d) return; const phone = JSON.parse(db.vault.unlock(d.address_enc, 'push')), k = await ourKey(db);
  const r = await http(phone.endpoint, { method: 'POST', body: sealFor(phone.keys, JSON.stringify({ title, body, view, app: config.app.title })), headers: { TTL: String(C.keepSeconds), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: `vapid t=${pass(k, phone.endpoint, appUrl)}, k=${publicKey(k)}` } });
  if ([404, 410].includes(r.status)) return db.run('DELETE FROM push_devices WHERE id=?', d.id); if (r.status > 299) throw new Error(`The phone service answered ${r.status}`); await db.run('UPDATE push_devices SET last_at=now() WHERE id=?', d.id);
}
/** Put an alert in the queue for some devices. */
const queue = (db, shopId, devices, kind, m, dedupe) => Promise.all(devices.map(d => db.run(`INSERT INTO outbox (shop_id,channel,recipient,subject,body,dedupe_key,created_at) VALUES (?,'push','',?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING`, shopId, kind, db.vault.lock(JSON.stringify({ deviceId: d.id, ...m }), 'outbox'), dedupe && `push:${shopId ?? 'desk'}:${dedupe}:${d.id}`, now())));
/** Tell everybody in this shop who chose this kind of alert and is still allowed to have it. `only` is one person; `not` leaves out whoever did it. */
export async function tellPhones({ db, shop }, kind, m, dedupe = null, { only = null, not = null } = {}) {
  const least = PUSH_KINDS[kind][1], list = await db.all(`SELECT d.id,u.role FROM push_devices d JOIN people u ON u.id=d.user_id WHERE d.shop_id=? AND u.active=1 AND (' '||d.kinds||' ') LIKE ? AND (?::int IS NULL OR u.id=?) AND (?::int IS NULL OR u.id<>?)`, shop.id, `% ${kind} %`, only, only, not, not);
  await queue(db, shop.id, list.filter(d => RANK[d.role] >= least), kind, m, dedupe);
}
/** Tell the support desk's phones. Run inside db.desk(). */
export const tellDeskPhones = async (db, m, dedupe = null) => queue(db, null, await db.all('SELECT d.id FROM push_devices d JOIN support_people p ON p.id=d.person_id WHERE p.active=1 AND p.mails=1'), 'desk', m, dedupe);

/** Check what a browser gave us. */
function phoneIn(b) { const s = b.address ?? {}, endpoint = text(s.endpoint, 'Phone address', { max: 1000 }), bad = SafeHttp.problem(endpoint); if (bad) fail('invalid', bad); const p256dh = text(s.keys?.p256dh, 'Phone key', { max: 200 }), auth = text(s.keys?.auth, 'Phone key', { max: 60 }); if (Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) fail('invalid', 'That phone key is not right'); return { endpoint, keys: { p256dh, auth } }; }
/** This person's devices, what they can choose, and the key their browser needs. */
export async function pushView({ db, user, level, shop }) { return { key: publicKey(await ourKey(db)), kinds: Object.entries(PUSH_KINDS).filter(([, k]) => level >= k[1]).map(([key, [title]]) => ({ key, title })), devices: (await db.all('SELECT id,device,kinds,at,last_at AS "lastAt",address_hash AS hash FROM push_devices WHERE user_id=? AND shop_id=? ORDER BY id', user.id, shop.id)).map(d => ({ ...d, kinds: d.kinds.split(' ').filter(Boolean) })) }; }
/** Turn alerts on for this device, or change which ones it gets. */
export async function pushOn({ db, shop, org, user, level, device }, b) {
  const p = phoneIn(b), kinds = Object.keys(PUSH_KINDS).filter(k => b.kinds?.includes?.(k) && level >= PUSH_KINDS[k][1]); if (!kinds.length) fail('invalid', 'Choose at least one thing to be told about'); if ((await db.get('SELECT COUNT(*) n FROM push_devices WHERE user_id=?', user.id)).n >= C.mostDevices) fail('many', 'You have alerts on too many devices. Turn one off first.', 409);
  await db.run('DELETE FROM push_devices WHERE address_hash=?', sha(p.endpoint)); const id = await db.insert('INSERT INTO push_devices (org_id,shop_id,user_id,address_hash,address_enc,device,kinds) VALUES (?,?,?,?,?,?,?)', org, shop.id, user.id, sha(p.endpoint), db.vault.lock(JSON.stringify(p), 'push'), device ?? '', kinds.join(' '));
  await audit(db, shop.id, user.id, 'alerts_on', id, { kinds }); await queue(db, shop.id, [{ id }], 'test', { title: 'Alerts are on', body: `${shop.name} will tell you here.` }); return { ok: true, id };
}
/** Turn alerts off for one of your own devices. */
export async function pushOff({ db, shop, user }, b) { if (!await db.run('DELETE FROM push_devices WHERE user_id=? AND (id=? OR address_hash=?)', user.id, Number.isInteger(b.id) ? b.id : 0, b.endpoint ? sha(String(b.endpoint)) : '')) fail('missing', 'That device has no alerts', 404); await audit(db, shop.id, user.id, 'alerts_off'); return { ok: true }; }
/** The desk's own alerts: the key, and turning them on or off for this device. */
export async function deskPush({ db, person }, b) {
  if (b.off) await db.run('DELETE FROM push_devices WHERE person_id=? AND address_hash=?', person.id, sha(String(b.endpoint))); else if (b.address) { const p = phoneIn(b); await db.run('DELETE FROM push_devices WHERE address_hash=? AND person_id IS NOT NULL', sha(p.endpoint)); await db.run(`INSERT INTO push_devices (person_id,address_hash,address_enc,kinds) VALUES (?,?,?,'desk')`, person.id, sha(p.endpoint), db.vault.lock(JSON.stringify(p), 'push')); await tellDeskPhones(db, { title: 'Alerts are on', body: 'The support desk will tell you here.' }); }
  return { key: publicKey(await ourKey(db)) };
}
