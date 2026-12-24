// Everything an owner can change without touching code. Every change is recorded.
import { fail, int, text, oneOf, audit, sha, token, now, checkSecret, limiter } from './core.js';
import { providers, stripe } from './cards.js';
import { queuePrint, testPage, kickBytes } from './hardware.js';
import { newTotpSecret, checkTotp, verifyRecords, checkSeal } from './vault.js';
import { randomBytes } from 'node:crypto';

export const DEFAULTS = {
  printer: { mode: 'none', address: '', port: 9100, name: '', width: 42, pound: 'cp858', cut: true },
  drawer: { openOnCard: false, pin: 0, pulse: 50 },
  receipt: { print: 'always', header: '', footer: 'Thank you' },
  card: { provider: 'separate', readerId: '', readerName: '', live: false },
  stock: { coverDays: 7, alertHour: 8 },
  daily: { summary: true },
};
export function settings(db, shopId) {
  const out = structuredClone(DEFAULTS);
  for (const r of db.all('SELECT key,value FROM settings WHERE shop_id=?', shopId)) if (out[r.key]) Object.assign(out[r.key], JSON.parse(r.value));
  return out;
}
const save = (db, shopId, key, value) => db.run('INSERT INTO settings (shop_id,key,value) VALUES (?,?,?) ON CONFLICT (shop_id,key) DO UPDATE SET value=excluded.value', shopId, key, JSON.stringify(value));
export function secret(db, shopId, name) {
  const r = db.get('SELECT value FROM secrets WHERE shop_id=? AND name=?', shopId, name);
  return r ? db.vault.unlock(r.value, `${shopId}:${name}`) : null;
}
const saveSecret = (db, shopId, name, value) => db.run('INSERT INTO secrets (shop_id,name,value) VALUES (?,?,?) ON CONFLICT (shop_id,name) DO UPDATE SET value=excluded.value', shopId, name, db.vault.lock(value, `${shopId}:${name}`));

/** Ask for the password again before anything that touches money or sign-in. */
export function reconfirm(user, password) {
  const l = limiter(`confirm:${user.id}`);
  if (!checkSecret(password ?? '', user.password_hash)) { l.bad(); fail('wrong', 'Your password is not right', 403); }
  l.good();
}

const PRIVATE_IP = /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|127\.0\.0\.1)$/;
export function printerProblem(p) {
  if (p.mode === 'network' && (!PRIVATE_IP.test(p.address) || p.address.split('.').some(n => n > 255))) return 'Enter the printer’s address on your shop network, like 192.168.1.50';
  if (p.mode === 'windows' && !/^[A-Za-z0-9_-]{1,40}$/.test(p.name)) return 'Share the printer in Windows with a name using only letters, numbers and dashes';
  if (p.mode === 'cups' && !/^[A-Za-z0-9_-]{1,60}$/.test(p.name)) return 'Enter the printer’s name as the computer lists it';
  if (p.mode === 'device' && !/^\/dev\/(usb\/)?lp\d{1,2}$/.test(p.name)) return 'Enter a printer device such as /dev/usb/lp0';
  return null;
}
const bool = v => v === true;
const CHECK = {
  printer: b => {
    const p = { mode: oneOf(b.mode, 'Connection', ['none', 'network', 'windows', 'cups', 'device']), address: String(b.address ?? '').trim(), port: int(b.port ?? 9100, 'Port', { min: 1, max: 65535 }), name: String(b.name ?? '').trim(),
      width: oneOf(b.width, 'Paper width', [32, 42, 48]), pound: oneOf(b.pound, '£ sign', ['cp858', 'cp437', 'cp1252']), cut: bool(b.cut) };
    const bad = printerProblem(p); if (bad) fail('invalid', bad); return p;
  },
  drawer: b => ({ openOnCard: bool(b.openOnCard), pin: oneOf(b.pin, 'Drawer socket', [0, 1]), pulse: int(b.pulse ?? 50, 'Signal length', { min: 20, max: 400 }) }),
  receipt: b => ({ print: oneOf(b.print, 'When to print', ['always', 'ask']), header: text(b.header, 'Top line', { max: 160, optional: true }) ?? '', footer: text(b.footer, 'Bottom line', { max: 160, optional: true }) ?? '' }),
  stock: b => ({ coverDays: int(b.coverDays, 'Days each order should last', { min: 1, max: 60 }), alertHour: int(b.alertHour, 'Hour', { max: 23 }) }),
  daily: b => ({ summary: bool(b.summary) }),
};

export function getAll({ db, shop, agents }) {
  const seen = agents.get(shop.id), key = secret(db, shop.id, 'stripe');
  const lastJob = db.get(`SELECT status,error FROM print_jobs WHERE shop_id=? AND status IN ('printed','failed') ORDER BY id DESC LIMIT 1`, shop.id) ?? null;
  return { ...settings(db, shop.id), shop: { name: shop.name, vatNumber: shop.vat_number ?? '', alcoholFrom: shop.alcohol_from, alcoholTo: shop.alcohol_to },
    stripeKey: key ? `${key.slice(0, 8)}…${key.slice(-4)}` : null, agent: { seenAt: seen ? new Date(seen).toISOString() : null, online: !!seen && Date.now() - seen < 15000 }, lastJob };
}
export function saveSettings({ db, shop, user }, b) {
  return db.tx(() => {
    if (b.key === 'shop') {
      const v = b.value ?? {}, time = t => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t ?? '') ? t : fail('invalid', 'Times should look like 08:00'));
      const next = [text(v.name, 'Shop name', { max: 80 }), text(v.vatNumber, 'VAT number', { max: 20, optional: true }), time(v.alcoholFrom), time(v.alcoholTo)];
      db.run('UPDATE shops SET name=?,vat_number=?,alcohol_from=?,alcohol_to=? WHERE id=?', ...next, shop.id);
      audit(db, shop.id, user.id, 'settings_changed', 'shop', { from: [shop.name, shop.vat_number, shop.alcohol_from, shop.alcohol_to], to: next });
      return { ok: true };
    }
    const check = Object.hasOwn(CHECK, b.key) ? CHECK[b.key] : fail('invalid', 'Unknown setting');
    const from = settings(db, shop.id)[b.key], to = check(b.value ?? {});
    save(db, shop.id, b.key, to);
    audit(db, shop.id, user.id, 'settings_changed', b.key, { from, to });
    return { ok: true };
  });
}

/** Choose how cards are taken. A provider is only switched on once it has answered. */
export async function saveCard({ db, shop, user, http }, b) {
  reconfirm(user, b.password);
  const provider = oneOf(b.provider, 'Card machine', Object.keys(providers));
  let next = { ...DEFAULTS.card, provider };
  let key;
  if (provider === 'stripe') {
    key = text(b.key, 'Stripe key', { max: 300, optional: true }) ?? secret(db, shop.id, 'stripe') ?? fail('invalid', 'Paste your Stripe key');
    if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(key)) fail('invalid', 'That does not look like a Stripe key. It starts with rk_ or sk_');
    const readers = await stripe.readers({ key, http });
    if (!b.readerId) return { chooseReader: readers };
    const r = readers.find(x => x.id === b.readerId) ?? fail('invalid', 'That card machine is not on this Stripe account');
    next = { provider, readerId: r.id, readerName: r.name, live: key.includes('_live_') };
  }
  db.tx(() => {
    const from = settings(db, shop.id).card;
    if (key) saveSecret(db, shop.id, 'stripe', key); else db.run(`DELETE FROM secrets WHERE shop_id=? AND name='stripe'`, shop.id);
    save(db, shop.id, 'card', next);
    audit(db, shop.id, user.id, 'settings_changed', 'card', { from, to: next });
  });
  return { ok: true };
}

export function testPrinter({ db, shop, user }, b) {
  const s = settings(db, shop.id);
  if (s.printer.mode === 'none') fail('no_printer', 'Save how the printer is connected first', 409);
  const what = oneOf(b.what, 'Test', ['page', 'drawer0', 'drawer1']);
  const id = queuePrint(db, shop.id, what === 'page' ? testPage(shop, s) : kickBytes({ pin: what === 'drawer1' ? 1 : 0, pulse: s.drawer.pulse }), false);
  audit(db, shop.id, user.id, 'equipment_test', what);
  return { job: id };
}
export function newAgentToken({ db, shop, user }, b) {
  reconfirm(user, b.password);
  const t = token();
  db.run('UPDATE shops SET agent_token_hash=? WHERE id=?', sha(t), shop.id);
  audit(db, shop.id, user.id, 'agent_token_changed', shop.id);
  return { token: t };
}
export function addCategory({ db, shop, user }, b) {
  const name = text(b.name, 'Name', { max: 40 });
  if (db.get('SELECT 1 FROM categories WHERE name=? COLLATE NOCASE', name)) fail('exists', 'That category already exists', 409);
  const id = Number(db.run('INSERT INTO categories (name,vat_rate,rule) VALUES (?,?,?)', name, oneOf(b.vatRate, 'VAT rate', [0, 5, 20]), oneOf(b.rule, 'Age rule', ['none', 'alcohol', 'tobacco', 'nicotine'])).lastInsertRowid);
  audit(db, shop.id, user.id, 'category_added', id, { name, vatRate: b.vatRate, rule: b.rule });
  return { id };
}

/* ---- Two-step sign-in ---- */
export function twoStep({ db, shop, user }, b) {
  reconfirm(user, b.password);
  const label = `totp:${user.id}`;
  if (b.step === 'start') {
    if (user.totp_on) fail('on', 'Two-step sign-in is already on', 409);
    const s = newTotpSecret();
    db.run('UPDATE users SET totp_secret=? WHERE id=?', db.vault.lock(s, label), user.id);
    return { secret: s, link: `otpauth://totp/${encodeURIComponent(`${shop.name}:${user.email}`)}?secret=${s}&issuer=${encodeURIComponent(shop.name)}` };
  }
  if (!user.totp_secret) fail('start', 'Start again', 409);
  const step = checkTotp(db.vault.unlock(user.totp_secret, label), b.code, user.totp_last ?? 0) ?? fail('wrong', 'That code is not right. Check the phone’s clock is automatic.', 403);
  if (b.step === 'confirm') {
    const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex'));
    db.run('UPDATE users SET totp_on=1,totp_last=?,recovery=? WHERE id=?', step, JSON.stringify(codes.map(sha)), user.id);
    audit(db, shop.id, user.id, 'two_step_on', user.id);
    return { codes };
  }
  if (b.step === 'off') {
    db.run('UPDATE users SET totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', user.id);
    audit(db, shop.id, user.id, 'two_step_off', user.id);
    return { ok: true };
  }
  fail('invalid', 'Unknown step');
}
/** Second step at sign-in: an app code, or a recovery code that works once. */
export function secondStep(db, u, code) {
  const c = String(code ?? '').replace(/\s/g, '').toLowerCase();
  const step = checkTotp(db.vault.unlock(u.totp_secret, `totp:${u.id}`), c, u.totp_last ?? 0);
  if (step) { db.run('UPDATE users SET totp_last=? WHERE id=?', step, u.id); return true; }
  const left = JSON.parse(u.recovery ?? '[]'), i = left.indexOf(sha(c));
  if (i < 0) return false;
  left.splice(i, 1); db.run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(left), u.id);
  audit(db, u.shop_id, u.id, 'recovery_code_used', u.id, { left: left.length });
  return true;
}
export function signOutEverywhere({ db, shop, user, sid }) {
  const n = db.run('DELETE FROM sessions WHERE token_hash<>? AND user_id IN (SELECT id FROM users WHERE shop_id=?)', sha(sid), shop.id).changes;
  audit(db, shop.id, user.id, 'signed_everyone_out', shop.id, { sessions: Number(n) });
  return { count: Number(n) };
}

/** A plain list of what is and is not safe yet. */
export function safetyCheck({ db, shop, user, appUrl, mailOn, lastBackup }) {
  const s = settings(db, shop.id), owners = db.all(`SELECT name,totp_on FROM users WHERE shop_id=? AND role='owner' AND active=1`, shop.id);
  const demo = !!db.get(`SELECT 1 FROM users WHERE shop_id=? AND email LIKE '%@demo.test'`, shop.id), backup = lastBackup();
  return [
    { ok: owners.every(o => o.totp_on), text: 'Every owner uses two-step sign-in', fix: 'Turn it on below' },
    { ok: appUrl.startsWith('https:'), text: 'The connection is encrypted (HTTPS)', fix: 'Ask your developer to put the server behind HTTPS and set APP_URL' },
    { ok: mailOn, text: 'Emails can be sent', fix: 'Ask your developer to set SMTP_URL' },
    { ok: !!backup && Date.now() - backup < 36 * 36e5, text: 'A backup was made in the last day and a half', fix: 'Leave the server running overnight, and copy backups somewhere else' },
    { ok: s.card.provider === 'separate' || s.card.live, text: 'Card payments are real, not practice', fix: 'Choose your real card machine above' },
    { ok: !demo, text: 'No demo accounts', fix: 'Start a fresh database for the real shop' },
  ];
}
export const checkRecords = ({ db, shop, user }, b) => {
  const r = verifyRecords(db), out = { ...r, sealOk: b.seal ? checkSeal(db, b.seal) : null };
  audit(db, shop.id, user.id, 'records_checked', '', { ok: r.ok, sealOk: out.sealOk });
  return out;
};
export { now };
