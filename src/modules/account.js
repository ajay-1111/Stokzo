// Signing in and staying safe: passwords, PINs, two-step sign-in, sessions, invitations and resets.
import { wasHelpPin } from './help.js';
import { randomBytes, createHash } from 'node:crypto';
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { id } from '../shared/Validator.js';
import { now, fromNow } from '../shared/Clock.js';
import { audit, securityEvent } from '../shared/AuditTrail.js';
import { Guard, limit } from '../shared/Guard.js';
import { Totp } from '../shared/Totp.js';
import { sha, token } from '../shared/tokens.js';
import { queueEmail, addressOf } from './notify.js';

const S = config.security;
/** Checked when nobody has the address, so an unknown address takes just as long as a wrong password. */
let nobody;

/* ---- Passwords and PINs ---- */
/** Is this password in a known leak? Only the first five characters of its fingerprint ever leave the server. If the service is down, the password is allowed. */
export async function leaked(password, http = fetch) {
  if (!S.checkBreachedPasswords) return false;
  const h = createHash('sha1').update(password).digest('hex').toUpperCase();
  try { const r = await http(S.breachUrl + h.slice(0, 5), { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(2500) }); return r.ok && (await r.text()).split('\n').some(l => { const [end, n] = l.trim().split(':'); return end === h.slice(5) && Number(n) > 0; }); } catch { return false; }
}
// Words and keyboard runs that people try first, whatever length they are stretched to.
const EASY = /^(?:pass(?:word)?|qwerty\w*|letmein|welcome|admin|\d{1,4})+$/, RUNS = ['1234567890', '0987654321', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm'].map(r => r.repeat(20));
/** Accept a password, or say why not. Length matters most; `known` holds words like the person's name that must not be the whole of it. */
export async function goodPassword(v, known = []) {
  if (typeof v !== 'string' || v.length < S.passwordMin || v.length > S.passwordMax) fail('weak', `Passwords need at least ${S.passwordMin} characters. Three random words work well.`);
  const plain = v.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (new Set(v).size < 5 || known.some(k => k && k.toLowerCase().split(/[\s@.]+/).some(w => w.length > 3 && plain.replaceAll(w, '').length < 6)) || EASY.test(plain) || RUNS.some(r => r.includes(plain))) fail('weak', 'That password is too easy to guess');
  if (await leaked(v)) fail('weak', 'That password has appeared in a data leak. Choose a different one.');
  return v;
}
/** Accept a PIN, or say why not. Managers and owners approve things with theirs, so it is longer. */
export function goodPin(v, role) {
  const min = role === 'staff' ? S.pinMin : S.managerPinMin;
  if (typeof v !== 'string' || !new RegExp(`^\\d{${min},${S.pinMax}}$`).test(v)) fail('weak', `This PIN needs ${min} to ${S.pinMax} digits`);
  if (/^(\d)\1+$/.test(v) || '01234567890123456789'.includes(v) || '98765432109876543210'.includes(v)) fail('weak', 'That PIN is too easy to guess');
  return v;
}

/* ---- Sessions ---- */
/** A short name for a browser, such as "Chrome on Windows". The full text is never kept. */
export function deviceName(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} on ${o}` : b;
}
/** Start a session and return its token. Only a fingerprint of the token is stored. */
export async function startSession(db, u, auth, { shop = u.shop_id, device = '' } = {}) {
  const t = token();
  await db.run('INSERT INTO sessions (token_hash,user_id,org_id,shop_id,auth,device,expires_at) VALUES (?,?,?,?,?,?,?)', sha(t), u.id, u.org_id, shop, auth, device, fromNow({ hours: S.session.hours }));
  return t;
}
/** Sign a person out everywhere, or everywhere except here. */
export const endSessions = (db, userId, except = '') => db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', userId, except);
/** Where you are signed in. */
export const mySessions = async ({ db, user, sid }) => (await db.all('SELECT token_hash,device,auth,created_at,seen_at FROM sessions WHERE user_id=? AND expires_at>now() ORDER BY seen_at DESC', user.id)).map(({ token_hash, ...s }) => ({ ...s, id: token_hash.slice(0, 16), here: token_hash === sha(sid) }));
/** Sign out one device, or all the others. */
export async function endSession({ db, shop, user, sid }, b) {
  const n = b.id ? await db.run('DELETE FROM sessions WHERE user_id=? AND left(token_hash,16)=?', user.id, String(b.id)) : await endSessions(db, user.id, sha(sid));
  await audit(db, shop.id, user.id, 'device_signed_out', user.id, { count: n }); return { count: n };
}
/** Sign out everyone in this shop except the owner asking. */
export async function signOutEverywhere({ db, shop, user, sid }) {
  const n = await db.run('DELETE FROM sessions WHERE token_hash<>? AND (shop_id=? OR user_id IN (SELECT id FROM people))', sha(sid), shop.id);
  await audit(db, shop.id, user.id, 'signed_everyone_out', shop.id, { sessions: n }); return { count: n };
}

/* ---- Signing in ---- */
/**
 * Check an email and password, and the second step if it is on. Returns { user } or { needsCode }.
 * Every wrong answer looks the same from outside, so nobody can find out who has an account.
 */
export async function signIn(db, b, { ip, device }) {
  const mail = String(b.email ?? '').trim().toLowerCase().slice(0, 254), prints = db.vault.fingerprints(mail);
  const near = await limit(db, 'login', `${mail}|${ip}`); await limit(db, 'loginAddress', ip); const all = await limit(db, 'loginAccount', mail);
  let u; for (const f of prints) u ??= await db.get('SELECT * FROM auth_by_email(?)', f);
  nobody ??= await db.vault.hash('nobody has this password');
  const right = await db.vault.check(b.password, u?.password_hash ?? nobody);
  const where = { ip, device, org: u?.org_id, shop: u?.shop_id, user: u?.id };
  if (!u?.password_hash || !right) { await securityEvent(db, { ...where, event: 'sign_in_failed' }); fail('wrong', 'Email or password is not right', 401); }
  return db.as({ org: u.org_id, shop: u.shop_id }, async () => {
    // Owners and employees have separate doors. Only someone with the right password learns which is theirs.
    if (b.as && (b.as === 'owner') !== (u.role === 'owner')) { await near.good(); fail('wrong_door', u.role === 'owner' ? 'This is an owner account. Use the owner sign-in.' : 'This is an employee account. Use the employee sign-in.', 403); }
    if (u.totp_on) {
      if (!b.code) { await near.good(); return { needsCode: true }; }
      const codes = await limit(db, 'code', u.id);
      if (!await secondStep(db, u, b.code)) { await securityEvent(db, { ...where, event: 'code_failed' }); fail('wrong', 'That code is not right', 401); }
      await codes.good();
    }
    await near.good(); await all.good();
    if (db.vault.outdated(u.password_hash)) await db.run('UPDATE users SET password_hash=? WHERE id=?', await db.vault.hash(b.password), u.id);
    const known = await db.get('SELECT 1 FROM security_events WHERE user_id=? AND event=? AND device=? LIMIT 1', u.id, 'signed_in', device), any = known ?? await db.get(`SELECT 1 FROM security_events WHERE user_id=? AND event='signed_in' LIMIT 1`, u.id);
    await securityEvent(db, { ...where, event: 'signed_in' });
    if (!known && any && u.email_enc) await queueEmail(db, u.shop_id, addressOf(db, u), 'New sign-in to your account', `Hi ${u.name},\n\nYour account was used on ${device}. If that was you, there is nothing to do. If not, change your password now and sign out other devices.`, null,
      { pic: 'security', shop: config.app.title, title: 'New sign-in to your account', lead: `Your account was used on ${device}.`, button: 'Check my account', note: 'If that was you, there is nothing to do. If not, change your password now and sign out other devices.' });
    await audit(db, u.shop_id, u.id, 'signed_in', 'password');
    return { user: u, mustSetTwoStep: S.ownersNeedTwoStep && u.role === 'owner' && !u.totp_on };
  });
}
/** Second step at sign-in: an app code, or a recovery code that works once. */
async function secondStep(db, u, code) {
  const c = String(code ?? '').replace(/\s/g, '').toLowerCase().slice(0, 40);
  return db.tx(async () => {
    const f = await db.get('SELECT * FROM users WHERE id=? FOR UPDATE', u.id), step = Totp.check(db.vault.unlock(f.totp_secret, `totp:${u.id}`), c, f.totp_last ?? 0);
    if (step) { await db.run('UPDATE users SET totp_last=? WHERE id=?', step, u.id); return true; }
    const left = JSON.parse(f.recovery ?? '[]'), i = left.indexOf(sha(c));
    if (i < 0) return false;
    left.splice(i, 1); await db.run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(left), u.id);
    await audit(db, u.shop_id, u.id, 'recovery_code_used', u.id, { left: left.length });
    return true;
  });
}
/** Another person takes over the till with their PIN. They act as an employee until they use a password. */
export async function switchPerson({ db, shop, user, sid, device }, b) {
  const u = await db.get('SELECT * FROM people WHERE id=? AND active=1', id(b.userId)) ?? fail('missing', 'Not found', 404);
  if (!await Guard.pin(db, u, b.pin) && !await wasHelpPin(db, shop, u, b.pin)) { await securityEvent(db, { org: u.org_id, shop: shop.id, user: u.id, event: 'pin_failed', device }); fail('wrong', 'That PIN is not right', 403); }
  await db.run('DELETE FROM sessions WHERE token_hash=?', sha(sid));
  const t = await startSession(db, u, 'pin', { shop: shop.id, device });
  await audit(db, shop.id, u.id, 'signed_in', 'pin', { after: user.id }); return t;
}

/* ---- Two-step sign-in ---- */
/** Turn two-step sign-in on or off. b.step is start, confirm or off. */
export async function twoStep({ db, shop, user, sid }, b) {
  await Guard.password(db, user, b.password);
  const label = `totp:${user.id}`;
  if (b.step === 'start') {
    if (user.totp_on) fail('on', 'Two-step sign-in is already on', 409);
    const s = Totp.secret();
    await db.run('UPDATE users SET totp_secret=? WHERE id=?', db.vault.lock(s, label), user.id);
    return { secret: s, link: `otpauth://totp/${encodeURIComponent(`${config.app.title}:${addressOf(db, user)}`)}?secret=${s}&issuer=${encodeURIComponent(config.app.title)}` };
  }
  if (!user.totp_secret) fail('start', 'Start again', 409);
  const codes = await limit(db, 'code', user.id);
  const step = Totp.check(db.vault.unlock(user.totp_secret, label), b.code, user.totp_last ?? 0) ?? fail('wrong', 'That code is not right. Check the phone’s clock is automatic.', 403);
  await codes.good();
  if (b.step === 'confirm') {
    const list = Array.from({ length: S.recoveryCodes }, () => randomBytes(8).toString('hex'));
    await db.run('UPDATE users SET totp_on=1,totp_last=?,recovery=? WHERE id=?', step, JSON.stringify(list.map(sha)), user.id);
    await endSessions(db, user.id, sha(sid)); await audit(db, shop.id, user.id, 'two_step_on', user.id);
    return { codes: list };
  }
  if (b.step === 'off') {
    await db.run('UPDATE users SET totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', user.id);
    await audit(db, shop.id, user.id, 'two_step_off', user.id); return { ok: true };
  }
  fail('invalid', 'Unknown step');
}

/* ---- Invitations, resets and changes ---- */
/** Email somebody a link to choose their password. The link works once and then stops. */
export async function sendLink({ db, appUrl }, u, kind, { shop, subject, lead, button, note }) {
  const t = token(), ends = kind === 'invite' ? { days: S.inviteDays } : { minutes: S.resetMinutes };
  await db.run('UPDATE user_tokens SET used_at=now() WHERE user_id=? AND used_at IS NULL', u.id);
  await db.run('INSERT INTO user_tokens (token_hash,user_id,org_id,kind,expires_at) VALUES (?,?,?,?,?)', sha(t), u.id, db.scope().org, kind, fromNow(ends));
  const link = `${appUrl}/#set=${t}`;
  await queueEmail(db, db.scope().shop, u.mail, subject, `Hi ${u.name},\n\n${lead}\n\n${link}\n\n${note}`, null, { pic: 'security', shop, title: subject, lead: `Hi ${u.name.split(' ')[0]}, ${lead}`, button, link, note });
}
/** Invite a new member of the team. */
export const invite = (ctx, u) => sendLink(ctx, u, 'invite', { shop: ctx.shop.name, subject: `Welcome to ${ctx.shop.name}`, lead: `your sign-in for ${ctx.shop.name} is ready. Choose a password to start.`, button: 'Choose my password', note: `This link works once, for ${S.inviteDays} days.` });
/** Send an invitation again. */
export async function reinvite(ctx, b) {
  const { db, shop, user } = ctx, u = await db.get('SELECT * FROM people WHERE id=? AND active=1 AND email_enc IS NOT NULL', id(b.id)) ?? fail('missing', 'Not found', 404);
  if (u.password_hash) fail('done', 'This person has already chosen a password', 409);
  await invite(ctx, { id: u.id, name: u.name, mail: addressOf(db, u) }); await audit(db, shop.id, user.id, 'invited_again', u.id); return { ok: true };
}
/** Ask for a reset link. The answer is the same whether or not the address is known, and takes the same time. */
export async function askReset({ db, appUrl }, b, { ip }) {
  const mail = String(b.email ?? '').trim().toLowerCase().slice(0, 254);
  await limit(db, 'resetAddress', ip); await limit(db, 'reset', mail);
  let u; for (const f of db.vault.fingerprints(mail)) u ??= await db.get('SELECT * FROM auth_by_email(?)', f);
  if (u) setImmediate(() => db.as({ org: u.org_id, shop: u.shop_id }, () => sendLink({ db, appUrl }, { id: u.id, name: u.name, mail }, 'reset', { shop: config.app.title, subject: 'Reset your password', lead: 'use this link to choose a new password.', button: 'Choose a new password', note: `This link works once, for ${S.resetMinutes} minutes. If you did not ask for it, ignore this email and nothing will change.` })).catch(() => {}));
  return { ok: true };
}
/** Use an emailed link to set a password, and a PIN when joining. Two-step sign-in stays on. */
export async function useLink({ db }, b, { ip }) {
  await limit(db, 'link', ip);
  if (typeof b.token !== 'string' || b.token.length > 100) fail('link', 'That link has ended. Ask for a new one.', 410);
  const password = await goodPassword(b.password); // checked first, so a weak password does not use up the link
  const t = await db.get('SELECT * FROM token_take(?,?)', sha(b.token), ['reset', 'invite']) ?? fail('link', 'That link has ended. Ask for a new one.', 410);
  return db.as({ org: t.org_id, shop: t.shop_id }, async () => {
    const u = await db.get('SELECT * FROM users WHERE id=?', t.user_id);
    if (b.pin) try { goodPin(b.pin, u.role); } catch (e) { await db.run('UPDATE user_tokens SET used_at=NULL WHERE token_hash=?', sha(b.token)); throw e; } // the link still works after a weak PIN
    const hash = await db.vault.hash(password), pin = b.pin ? await db.vault.hash(b.pin, 'pin') : null;
    await db.run('UPDATE users SET password_hash=?,password_at=now(),pin_hash=COALESCE(?,pin_hash) WHERE id=?', hash, pin, u.id);
    await endSessions(db, u.id); await audit(db, t.shop_id, u.id, t.kind === 'invite' ? 'joined' : 'password_reset', u.id);
    return { ok: true, door: u.role === 'owner' ? 'owner' : 'team' };
  });
}
/** Change your own password. Every device is signed out. */
export async function changePassword({ db, shop, user }, b) {
  await Guard.password(db, user, b.current);
  await db.run('UPDATE users SET password_hash=?,password_at=now() WHERE id=?', await db.vault.hash(await goodPassword(b.next, [user.name, addressOf(db, user)])), user.id);
  await endSessions(db, user.id); await audit(db, shop.id, user.id, 'password_changed', user.id); return { ok: true };
}
/** Change your own PIN. */
export async function changePin({ db, shop, user }, b) {
  await Guard.password(db, user, b.current);
  await db.run('UPDATE users SET pin_hash=? WHERE id=?', await db.vault.hash(goodPin(b.pin, user.role), 'pin'), user.id);
  await audit(db, shop.id, user.id, 'pin_changed', user.id); return { ok: true };
}
/** Recent sign-ins and blocked attempts across the business. */
export const securityLog = ({ db }) => db.all('SELECT e.at,e.event,e.detail,e.ip,e.device,u.name FROM security_events e LEFT JOIN users u ON u.id=e.user_id ORDER BY e.id DESC LIMIT 200');
