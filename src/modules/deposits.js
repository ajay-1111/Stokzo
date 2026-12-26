// Bottle and can deposits. The deposit is added by itself from the date in configuration. It is the customer's money, so it is never a sale and has no VAT here.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, int } from '../shared/Validator.js';
import { settings } from './settings.js';
import { depositFor } from '../../shared/rules.js';

const D = config.deposit;
/** The deposit owed on a priced basket, as one extra line, or null. `lines` are { p, qty }. */
export const depositLine = (lines, today) => { const n = lines.reduce((t, l) => t + (l.p ? depositFor(D, l.p, today) * l.qty : 0), 0); return n ? { kind: 'deposit', name: `Bottle and can deposit x ${n}`, amount: n * D.pence } : null; };
/** Empty containers handed back at the till: money out to the customer. */
export async function depositBack({ db, shop }, count, today, broken) {
  const n = int(count, 'Containers', { min: 1, max: D.mostBack }); if (!(await settings(db, shop.id)).deposit.returns) broken('off', 'This shop does not take containers back'); if (today < D.from) broken('early', `Deposits start on ${D.from}`); return { kind: 'deposit', name: `Containers returned x ${n}`, amount: -n * D.pence };
}
/** Deposits taken and paid back between two dates. */
export async function depositReport({ db, shop }, q) {
  if (date(q.from, 'From') > date(q.to, 'To')) fail('invalid', 'Check the dates'); const s = (await settings(db, shop.id)).deposit, r = await db.get(`SELECT COALESCE(SUM(amount) FILTER (WHERE amount>0 AND x.refund_of IS NULL),0) taken, COALESCE(-SUM(amount) FILTER (WHERE amount<0 AND x.refund_of IS NULL),0) back, COALESCE(SUM(amount) FILTER (WHERE x.refund_of IS NOT NULL),0) undone FROM sale_extras x JOIN sales s ON s.id=x.sale_id WHERE x.kind='deposit' AND s.local_date BETWEEN ? AND ?`, q.from, q.to);
  return { ...s, from: q.from, to: q.to, starts: D.from, pence: D.pence, taken: Number(r.taken), back: Number(r.back), containers: Number(r.back) / D.pence, fee: Math.round((Number(r.back) / D.pence) * s.fee / 100), marked: (await db.get(`SELECT COUNT(*) n FROM products WHERE active=1 AND container<>'none'`)).n };
}
