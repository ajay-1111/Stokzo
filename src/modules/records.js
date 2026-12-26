// Proves that nothing was altered behind the app's back.
import { createHash } from 'node:crypto';
import { config } from '../shared/Config.js';

const COLS = {
  sales: 'id,shop_id,user_id,shift_id,kind,refund_of,total,vat,age_check,approved_by,offline,flags,note,created_at,local_date',
  sale_lines: 'id,product_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost,manual_reason,note,barcode,refund_line,deal',
  payments: 'id,method,amount,tendered,attempt_id',
  payslips: 'id,shop_id,user_id,period_from,period_to,pay_date,minutes,gross,tax,ni,pension,other_deductions,other_note,net,correction_of',
};
/** A fingerprint of any value. */
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** Fingerprints of several sales with their lines and payments. */
async function saleHashes(db, ids) {
  const by = rows => { const m = new Map(); for (const { sale_id, ...r } of rows) (m.get(sale_id) ?? m.set(sale_id, []).get(sale_id)).push(r); return m; };
  const sales = new Map((await db.all(`SELECT ${COLS.sales} FROM sales WHERE id=ANY(?)`, ids)).map(s => [s.id, s]));
  const lines = by(await db.all(`SELECT sale_id,${COLS.sale_lines} FROM sale_lines WHERE sale_id=ANY(?) ORDER BY id`, ids)), pays = by(await db.all(`SELECT sale_id,${COLS.payments} FROM payments WHERE sale_id=ANY(?) ORDER BY id`, ids));
  // Parts added in later versions are only sealed where they are used, so older sales keep the fingerprint they were sealed with.
  const later = by(await db.all(`SELECT sale_id,'extra' AS part,id,kind,service,name,amount,gift_id,refund_of FROM sale_extras WHERE sale_id=ANY(?) ORDER BY id`, ids));
  for (const r of await db.all('SELECT sale_id,id,grams,points_off FROM sale_lines WHERE sale_id=ANY(?) AND (grams IS NOT NULL OR points_off<>0) ORDER BY id', ids)) later.set(r.sale_id, [...later.get(r.sale_id) ?? [], [r.id, r.grams, r.points_off]]);
  for (const r of await db.all('SELECT sale_id,id,gift_id FROM payments WHERE sale_id=ANY(?) AND gift_id IS NOT NULL ORDER BY id', ids)) later.set(r.sale_id, [...later.get(r.sale_id) ?? [], [r.id, r.gift_id]]);
  for (const [part, sql] of [['tab', 'SELECT sale_id,id,tab_id AS n FROM payments WHERE sale_id=ANY(?) AND tab_id IS NOT NULL ORDER BY id'], ['owed', 'SELECT sale_id,id,tab_id AS n FROM sale_extras WHERE sale_id=ANY(?) AND tab_id IS NOT NULL ORDER BY id'], ['cut', 'SELECT sale_id,id,reduction_id AS n FROM sale_lines WHERE sale_id=ANY(?) AND reduction_id IS NOT NULL ORDER BY id']]) for (const r of await db.all(sql, ids)) later.set(r.sale_id, [...later.get(r.sale_id) ?? [], [part, r.id, r.n]]);
  return new Map(ids.map(i => [i, digest([sales.get(i) ?? null, lines.get(i) ?? [], pays.get(i) ?? [], ...(later.has(i) ? [later.get(i)] : [])])]));
}
/** The fingerprint of one sale. */
export const saleHash = async (db, id) => (await saleHashes(db, [id])).get(id);
/** The fingerprint of one payslip. A pay summary also says that it is one; older payslips keep the fingerprint they were sealed with. */
export async function payslipHash(db, id) { const p = await db.get(`SELECT ${COLS.payslips},before_tax FROM payslips WHERE id=?`, id); if (p && !p.before_tax) delete p.before_tax; return digest(p ?? null); }

/** Walk every record of this shop. Any edit, removal or reordering breaks the chain; any changed sale no longer matches its entry. */
export async function verifyRecords(db) {
  let prev = '', checked = 0, last = null, sales = 0, gone = 0;
  const problems = [], add = p => problems.length < 20 && problems.push(p), limit = (await db.get('SELECT (now()-make_interval(years=>?))::date AS d', config.retention.payYears)).d;
  for (let from = 0; ;) {
    const rows = await db.all('SELECT * FROM audit_log WHERE id>? ORDER BY id LIMIT 2000', from);
    if (!rows.length) break;
    const sold = rows.filter(r => r.action === 'sale' || r.action === 'refund'), current = await saleHashes(db, sold.map(r => r.entity));
    for (const r of rows) {
      if (r.id !== (last?.id ?? 0) + 1 || !db.vault.macOk([prev, r.id, r.shop_id, r.user_id, r.action, r.entity, r.detail, r.at], r.mac)) add(`Record ${r.id} was changed, or one before it was removed`);
      prev = r.mac; last = r; checked++;
      if (r.action === 'payslip_issued') { const h = JSON.parse(r.detail).hash, is = await payslipHash(db, Number(r.entity)); if (h !== is) { if (is === digest(null) && r.at.slice(0, 10) < limit) gone++; else add(`Payslip ${r.entity} was changed after it was issued`); } }
    }
    for (const r of sold) { sales++; if (JSON.parse(r.detail).hash !== current.get(r.entity)) add(`Sale ${r.entity.slice(0, 8)} was changed or removed after it was made`); }
    from = rows.at(-1).id;
    if (problems.length >= 20) break;
  }
  const head = await db.get('SELECT seq,mac FROM audit_heads');
  if (head && problems.length < 20 && (head.seq !== (last?.id ?? 0) || head.mac !== prev)) add('Records were removed from the end');
  const loose = await db.get(`SELECT COUNT(*) n, MIN(s.id::text) one FROM sales s WHERE NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.shop_id=s.shop_id AND a.action IN ('sale','refund') AND a.entity=s.id::text)`);
  if (loose.n) add(`${loose.n} sale${loose.n === 1 ? ' has' : 's have'} no matching record, starting with ${loose.one.slice(0, 8)}`);
  return { ok: !problems.length, checked, sales, expired: gone, problems, seal: last ? sealOf(last) : null };
}
/** A short code to keep somewhere else. If the end of the log is cut off, an old seal no longer checks out. */
export const sealOf = r => `${r.id ?? r.seq}-${r.mac.slice(0, 16)}`;
export async function checkSeal(db, seal) {
  const m = String(seal ?? '').trim().match(/^(\d{1,15})-([0-9a-f]{16})$/);
  return !!m && (await db.get('SELECT mac FROM audit_log WHERE id=?', Number(m[1])))?.mac?.slice(0, 16) === m[2];
}

