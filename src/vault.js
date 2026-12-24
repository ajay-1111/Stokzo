// Encryption for stored secrets, the tamper-evident record chain, and two-step sign-in codes.
import { createCipheriv, createDecipheriv, createHmac, createHash, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The master key lives outside the database, so a stolen database file does not reveal secrets. */
export function loadKey(dbPath, env = process.env) {
  if (env.SECRET_KEY) {
    const k = Buffer.from(env.SECRET_KEY, 'base64');
    if (k.length !== 32) throw new Error('SECRET_KEY must be 32 bytes in base64');
    return k;
  }
  if (dbPath === ':memory:') return randomBytes(32);
  const file = join(dirname(dbPath), 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
}

export function makeVault(master) {
  const derive = use => Buffer.from(hkdfSync('sha256', master, '', use, 32));
  const enc = derive('secrets'), mac = derive('audit');
  return {
    lock(plain, label) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', enc, iv).setAAD(Buffer.from(label));
      const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), data].map(b => b.toString('base64url')).join('.');
    },
    unlock(sealed, label) {
      const [iv, tag, data] = sealed.split('.').map(p => Buffer.from(p, 'base64url'));
      const d = createDecipheriv('aes-256-gcm', enc, iv).setAAD(Buffer.from(label)).setAuthTag(tag);
      return Buffer.concat([d.update(data), d.final()]).toString('utf8');
    },
    mac: parts => createHmac('sha256', mac).update(JSON.stringify(parts)).digest('hex'),
  };
}

const COLS = {
  sales: 'id,shop_id,user_id,shift_id,kind,refund_of,total,vat,age_check,approved_by,offline,flags,note,created_at,local_date',
  sale_lines: 'id,product_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost,manual_reason,note,barcode,refund_line',
  payments: 'id,method,amount,tendered,attempt_id',
  payslips: 'id,shop_id,user_id,period_from,period_to,pay_date,minutes,gross,tax,ni,pension,other_deductions,other_note,net,correction_of',
};
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const saleHash = (db, id) => digest([db.get(`SELECT ${COLS.sales} FROM sales WHERE id=?`, id) ?? null,
  db.all(`SELECT ${COLS.sale_lines} FROM sale_lines WHERE sale_id=? ORDER BY id`, id), db.all(`SELECT ${COLS.payments} FROM payments WHERE sale_id=? ORDER BY id`, id)]);
export const payslipHash = (db, id) => digest(db.get(`SELECT ${COLS.payslips} FROM payslips WHERE id=?`, id) ?? null);

/** Walk every record. Any edit, removal or reordering breaks the chain; any changed sale no longer matches its entry. */
export function verifyRecords(db) {
  let prev = '', started = false, checked = 0, last = null;
  const problems = [], seenSales = new Set();
  for (const r of db.all('SELECT * FROM audit_log ORDER BY id')) {
    if (!r.mac && !started) continue; // entries from before this feature existed
    started = true; checked++;
    if (r.mac !== db.vault.mac([prev, r.shop_id, r.user_id, r.action, r.entity, r.detail, r.at])) { problems.push(`Record ${r.id} was changed, or one before it was removed`); if (problems.length > 20) break; }
    prev = r.mac ?? ''; last = r;
    if (r.action === 'sale' || r.action === 'refund') {
      seenSales.add(r.entity);
      if (JSON.parse(r.detail).hash !== saleHash(db, r.entity)) problems.push(`Sale ${r.entity.slice(0, 8)} was changed or removed after it was made`);
    }
    if (r.action === 'payslip_issued') { const h = JSON.parse(r.detail).hash; if (h && h !== payslipHash(db, Number(r.entity))) problems.push(`Payslip ${r.entity} was changed after it was issued`); }
  }
  const first = db.get('SELECT MIN(at) t FROM audit_log WHERE mac IS NOT NULL').t;
  if (first) for (const s of db.all('SELECT id FROM sales WHERE received_at>=?', first)) if (!seenSales.has(s.id)) problems.push(`Sale ${s.id.slice(0, 8)} has no matching record`);
  return { ok: !problems.length, checked, sales: seenSales.size, problems: problems.slice(0, 20), seal: last ? sealOf(last) : null };
}
/** A short code to keep somewhere else. If the end of the log is cut off, an old seal no longer checks out. */
export const sealOf = r => `${r.id}-${r.mac.slice(0, 16)}`;
export function checkSeal(db, seal) {
  const m = String(seal ?? '').trim().match(/^(\d+)-([0-9a-f]{16})$/);
  return !!m && db.get('SELECT mac FROM audit_log WHERE id=?', Number(m[1]))?.mac?.slice(0, 16) === m[2];
}

/* ---- Authenticator app codes (RFC 6238) ---- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotpSecret = () => Array.from({ length: 32 }, () => B32[randomInt(32)]).join('');
export function totp(secret, step) {
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Returns the time step that matched, or null. A step already used is refused. */
export function checkTotp(secret, code, lastStep = 0, at = Date.now()) {
  if (!/^\d{6}$/.test(code ?? '')) return null;
  const t = Math.floor(at / 30000);
  for (const s of [t, t - 1, t + 1]) if (s > lastStep && timingSafeEqual(Buffer.from(totp(secret, s)), Buffer.from(code))) return s;
  return null;
}
