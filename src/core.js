import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadKey, makeVault } from './vault.js';

export class AppError extends Error {
  constructor(status, code, message, extra) { super(message); Object.assign(this, { status, code, extra }); }
}
export const fail = (code, message, status = 400, extra) => { throw new AppError(status, code, message, extra); };

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  // Columns added since the first version. Existing shops are upgraded in place.
  for (const [t, c, type] of [['audit_log', 'mac', 'TEXT'], ['users', 'totp_secret', 'TEXT'], ['users', 'totp_on', 'INTEGER NOT NULL DEFAULT 0'], ['users', 'totp_last', 'INTEGER'], ['users', 'recovery', 'TEXT'], ['users', 'perms', 'TEXT'],
    ['card_attempts', 'provider', 'TEXT'], ['print_jobs', 'error', 'TEXT'], ['outbox', 'view', 'TEXT']]) if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
  const cache = new Map();
  const prep = sql => cache.get(sql) ?? (cache.set(sql, db.prepare(sql)), cache.get(sql));
  let depth = 0;
  return {
    raw: db, vault: makeVault(loadKey(path)),
    get: (sql, ...a) => prep(sql).get(...a),
    all: (sql, ...a) => prep(sql).all(...a),
    run: (sql, ...a) => prep(sql).run(...a),
    /** Everything inside succeeds together or not at all. */
    tx(fn) {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE'); depth++;
      try { const r = fn(); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { depth--; }
    },
    close: () => db.close(),
  };
}

export const now = () => new Date().toISOString();
export const sha = s => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export function hashSecret(secret) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(secret, salt, 32).toString('hex')}`;
}
export function checkSecret(secret, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(String(secret), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

/** The shop's own date and time for a moment. */
export function local(tz, when = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(when)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour) };
}
export const addDays = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);

export function int(v, name, { min = 0, max = 100_000_000 } = {}) {
  if (!Number.isInteger(v) || v < min || v > max) fail('invalid', `${name} must be a whole number from ${min} to ${max}`);
  return v;
}
export function text(v, name, { max = 200, optional = false } = {}) {
  if (optional && (v == null || v === '')) return null;
  if (typeof v !== 'string' || !v.trim() || v.length > max) fail('invalid', `${name} is needed (up to ${max} characters)`);
  return v.trim();
}
export const oneOf = (v, name, list) => (list.includes(v) ? v : fail('invalid', `${name} must be one of: ${list.join(', ')}`));
export const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toFixed(2)}`;

/** Each record is chained to the one before with a key kept outside the database, so changes show up. */
export const audit = (db, shopId, userId, action, entity, detail) => db.tx(() => {
  const prev = db.get('SELECT mac FROM audit_log ORDER BY id DESC LIMIT 1')?.mac ?? '';
  const row = [shopId, userId ?? null, action, String(entity ?? ''), detail == null ? null : JSON.stringify(detail), now()];
  db.run('INSERT INTO audit_log (shop_id,user_id,action,entity,detail,at,mac) VALUES (?,?,?,?,?,?,?)', ...row, db.vault.mac([prev, ...row]));
});

const tries = new Map();
/** Allow a few wrong attempts, then make the caller wait. */
export function limiter(key, max = 5) {
  const t = tries.get(key);
  if (tries.size > 5000) for (const [k, v] of tries) if (Date.now() > v.until) tries.delete(k);
  if (t && t.count >= max && Date.now() < t.until) fail('locked', 'Too many wrong attempts. Try again in 5 minutes.', 429);
  return {
    bad() { const n = (t && Date.now() < t.until ? t.count : 0) + 1; tries.set(key, { count: n, until: Date.now() + 3e5 }); },
    good() { tries.delete(key); },
  };
}

/** A manager or owner approves something at the till with their own PIN. */
export function approver(db, shopId, a) {
  if (!a) return null;
  const u = db.get(`SELECT * FROM users WHERE id=? AND shop_id=? AND active=1 AND role IN ('manager','owner')`, a.userId ?? 0, shopId);
  if (!u) fail('approval', 'Choose a manager or owner to approve this', 403);
  const l = limiter(`pin:${u.id}`);
  if (!checkSecret(a.pin ?? '', u.pin_hash)) { l.bad(); fail('approval', 'That PIN is not right', 403); }
  l.good();
  return u;
}
