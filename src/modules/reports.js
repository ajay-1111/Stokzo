// Sales, revenue and profit reports, the live dashboard, the records screen and the owner's morning email.
import { fail } from '../shared/errors.js';
import { oneOf, date, text, id } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { now, fromNow, local, addDays, niceDay } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { Csv } from '../shared/Csv.js';
import { config } from '../shared/Config.js';
import { orderList, expiringSoon } from './stock.js';
import { expectedCash } from './sales.js';
import { adviceOn, askAdvice } from './advice.js';
import { bills, cashAhead, losses, overheads } from './money.js';
import { checks, laws, staffRecords } from './care.js';
import { askedList } from './asks.js';
import { helpCalls } from './help.js';
import { waitingOrders } from './weborders.js';

// Sales before VAT, minus the cost of goods. Manual sales have no cost until they are matched.
const COST = 'COALESCE(l.cost,f.cost)';
/** Every sold line with its sale, category, seller and product. */
const FROM = `FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id
  JOIN categories c ON c.id=l.category_id JOIN users u ON u.id=s.user_id LEFT JOIN products p ON p.id=COALESCE(l.product_id,f.product_id) `;
const SUMS = `COALESCE(SUM(l.line_total),0) AS sales, COALESCE(SUM(l.vat),0) AS vat,
  COALESCE(SUM(CASE WHEN ${COST} IS NOT NULL THEN l.line_total-l.vat-${COST} END),0) AS profit,
  COALESCE(SUM(CASE WHEN ${COST} IS NULL THEN l.line_total END),0) AS unmatched`;

/** The ways a report can be grouped. */
const GROUPS = {
  day: 's.local_date::text', week: `to_char(s.local_date,'IYYY-"W"IW')`, month: `to_char(s.local_date,'YYYY-MM')`, year: `to_char(s.local_date,'YYYY')`, hour: `lpad(s.local_hour::text,2,'0') || ':00'`,
  category: 'c.name', product: 'COALESCE(p.name,l.name)', staff: 'u.name',
};

/** Revenue, VAT, profit and more between two dates. */
export async function report({ db, shop }, q) {
  if (date(q.from, 'From') > date(q.to, 'To')) fail('invalid', 'Check the dates');
  const group = oneOf(q.group ?? 'day', 'Group', [...Object.keys(GROUPS), 'payment']);
  const totals = await db.get(`SELECT ${SUMS}, COUNT(DISTINCT CASE WHEN s.kind='sale' THEN s.id END) AS transactions ${FROM} WHERE s.local_date BETWEEN ? AND ?`, q.from, q.to);
  const rows = group === 'payment'
    ? await db.all(`SELECT CASE p.method WHEN 'cash' THEN 'Cash' WHEN 'card' THEN 'Card' WHEN 'gift' THEN 'Gift card' WHEN 'tab' THEN 'On a tab' WHEN 'app' THEN 'Paid in a delivery app' ELSE 'Card (separate machine)' END AS label, SUM(p.amount) AS sales, COUNT(*) AS count FROM payments p JOIN sales s ON s.id=p.sale_id
        WHERE s.local_date BETWEEN ? AND ? GROUP BY p.method ORDER BY 2 DESC`, q.from, q.to)
    : await db.all(`SELECT ${GROUPS[group]} AS label, SUM(l.qty) AS items, ${SUMS} ${FROM} WHERE s.local_date BETWEEN ? AND ? GROUP BY 1
        ORDER BY ${['category', 'product', 'staff'].includes(group) ? '3 DESC, 1' : '1'} LIMIT 1000`, q.from, q.to);
  const wages = (await db.get(`SELECT COALESCE(SUM(gross),0) t FROM payslips WHERE status='issued' AND pay_date BETWEEN ? AND ?`, q.from, q.to)).t;
  const waste = (await db.get(`SELECT COALESCE(SUM(CASE p.sold_by WHEN 'weight' THEN round(-m.qty*p.cost/1000.0) ELSE -m.qty*p.cost END),0)::bigint t FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE m.reason IN ('breakage','expired','theft','own_use')
    AND (m.at AT TIME ZONE ?)::date BETWEEN ? AND ?`, shop.timezone, q.from, q.to)).t;
  const bills = await overheads(db, q.from, q.to);
  return { from: q.from, to: q.to, group, totals: { ...totals, wages, waste, bills, left: totals.profit - wages - waste - bills }, rows };
}

/** A report as a spreadsheet file. */
export function toCsv(r) {
  const cols = r.group === 'payment' ? ['label', 'count', 'sales'] : ['label', 'items', 'sales', 'vat', 'profit', 'unmatched'], names = { label: r.group, unmatched: 'manual sales with no cost yet' };
  return Csv.write([cols.map(c => names[c] ?? c), ...r.rows.map(row => cols.map(c => (['label', 'items', 'count'].includes(c) ? row[c] : Number((row[c] / 100).toFixed(2)))))]);
}

/** Everything on the owner's Today screen. */
export async function dashboard({ db, shop }) {
  const advice = askAdvice(shop), today = local(shop.timezone).date, last = addDays(today, -7);
  const t = await db.get(`SELECT ${SUMS}, COUNT(DISTINCT CASE WHEN s.kind='sale' THEN s.id END) AS transactions ${FROM} WHERE s.local_date=?`, today);
  const before = (await db.get('SELECT COALESCE(SUM(total),0) t FROM sales WHERE local_date=? AND created_at<=?', last, fromNow({ days: -7 }))).t;
  const shifts = await db.all('SELECT s.*, u.name FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.closed_at IS NULL');
  const groups = await orderList({ db, shop });
  const attention = [];
  const add = (n, text, view) => n && attention.push({ count: n, text, view });
  add((await db.get(`SELECT COUNT(*) n FROM card_attempts WHERE status='approved' AND sale_id IS NULL AND created_at<?`, fromNow({ minutes: -5 }))).n, 'card payments taken with no sale recorded', 'log');
  add((await db.get(`SELECT COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id WHERE l.manual_reason IS NOT NULL AND l.qty>0 AND f.line_id IS NULL`)).n, 'manual sales to match', 'fix');
  add((await db.get(`SELECT COUNT(*) n FROM sales WHERE flags<>'' AND local_date>=?`, last)).n, 'offline sales to check this week', 'log');
  add((await db.get(`SELECT COUNT(*) n FROM shifts WHERE closed_at>? AND counted<>expected`, fromNow({ days: -7 }))).n, 'drawer counts that did not match this week', 'log');
  add((await db.get(`SELECT COUNT(*) n FROM time_entries WHERE ended_at IS NOT NULL AND approved_by IS NULL`)).n, 'shifts of hours to approve', 'team');
  add((await db.get(`SELECT COUNT(*) n FROM print_jobs WHERE status IN ('failed','expired') AND expires_at>?`, fromNow({ days: -1 }))).n, 'receipts or drawer openings that failed today', 'setup');
  add((await expiringSoon({ db, shop })).length, `batches expiring within ${config.stock.expiryDays} days`, 'stock');
  // Problems with people first, then the law, then money.
  const care = await checks({ db, shop, user: { role: 'staff' } }), files = await staffRecords({ db, shop }), law = (await laws({ db, shop })).list.filter(l => !l.done && l.from <= addDays(today, config.laws.tellDays)), due = await bills({ db, shop }), ahead = await cashAhead({ db, shop }), lost = await losses({ db, shop }, { from: last, to: addDays(today, -1) });
  add((await waitingOrders({ db })).n, 'orders waiting for an answer', 'online'); add(care.bad, 'daily checks that needed action today', 'care'); add(files.list.filter(r => r.state !== 'fine').length, 'staff records that have run out or soon will', 'care/staff'); add(law.length, 'changes in the law to deal with', 'care/laws'); add(due.late, 'bills past their date', 'money/bills');
  add((await db.get(`SELECT COUNT(*) n FROM products WHERE active=1 AND marked_price IS NOT NULL AND price>marked_price`)).n, 'products dearer than the price printed on the pack', 'manage'); add((await db.get(`SELECT COUNT(*) n FROM supplier_claims WHERE status='open'`)).n, 'supplier refunds not asked for yet', 'helpers/deliveries'); add((await askedList({ db, shop })).list.filter(a => a.worth).length, 'things customers keep asking for', 'helpers/asks'); if (ahead.short) attention.unshift({ count: 1, text: `day soon when money may run out: ${niceDay(ahead.short)}`, view: 'money/ahead' });
  return {
    help: (await helpCalls(db)).map(h => ({ name: h.name, at: h.at })), lost: { total: lost.total, perDay: lost.perDay, before: lost.before, top: lost.list[0] ?? null }, checks: { done: care.done, all: care.items.length },
    today, sales: t.sales, vat: t.vat, profit: t.profit, unmatched: t.unmatched, transactions: t.transactions, lastWeek: before,
    hours: await db.all('SELECT local_hour AS hour, SUM(total) AS sales FROM sales WHERE local_date=? GROUP BY 1 ORDER BY 1', today),
    top: await db.all(`SELECT COALESCE(p.name,l.name) AS name, SUM(l.qty) AS qty, SUM(l.line_total) AS sales ${FROM} WHERE s.local_date=? GROUP BY 1 HAVING SUM(l.qty)>0 ORDER BY 3 DESC LIMIT 6`, today),
    drawers: await Promise.all(shifts.map(async s => ({ name: s.name, openedAt: s.opened_at, expected: await expectedCash(db, s) }))),
    working: await db.all('SELECT u.name, t.started_at AS since FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.ended_at IS NULL'),
    order: groups, attention, adviceOn: adviceOn(), advice: await advice,
  };
}

/** Write down a refused sale, an incident or an empty shelf. The words are encrypted, because they can describe a customer. */
export async function addEntry({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Type', ['refusal', 'incident', 'empty_shelf']), note = text(b.note, 'Note', { max: 500, optional: true });
  await db.run('INSERT INTO log_entries (shop_id,user_id,kind,detail,note,at) VALUES (?,?,?,?,?,?)', shop.id, user.id, kind, db.vault.lock(text(b.detail, 'What happened', { max: 500 }), 'log'), note && db.vault.lock(note, 'log'), now());
  await audit(db, shop.id, user.id, 'logged_' + kind);
  return { ok: true };
}
/** The Records screen: what was refused, counted, opened, flagged and changed. */
export async function logs({ db }) {
  const since = fromNow({ days: -30 }), open = v => v && db.vault.unlock(v, 'log');
  return {
    entries: (await db.all('SELECT e.*, u.name FROM log_entries e JOIN users u ON u.id=e.user_id ORDER BY e.id DESC LIMIT ' + config.lists.most)).map(e => ({ ...e, detail: open(e.detail), note: open(e.note) })),
    drawer: await db.all('SELECT d.*, u.name FROM drawer_events d JOIN users u ON u.id=d.user_id WHERE d.at>? ORDER BY d.id DESC LIMIT 500', since),
    shifts: await db.all('SELECT s.*, u.name FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.closed_at>? ORDER BY s.id DESC', since),
    flagged: await db.all(`SELECT s.id,s.total,s.flags,s.created_at,u.name FROM sales s JOIN users u ON u.id=s.user_id WHERE s.flags<>'' ORDER BY s.created_at DESC LIMIT 100`),
    cards: await db.all(`SELECT id,amount,status,created_at FROM card_attempts WHERE sale_id IS NULL AND status IN ('approved','unknown','pending') ORDER BY created_at DESC LIMIT 50`),
    audit: await db.all(`SELECT a.id,a.at,a.action,a.entity,a.detail,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.action<>'sale' ORDER BY a.id DESC LIMIT 100`),
  };
}

/** Search every record. */
export async function auditSearch({ db, shop }, q) {
  const w = ['(a.at AT TIME ZONE ?)::date BETWEEN ? AND ?'], v = [shop.timezone, date(q.from, 'From'), date(q.to, 'To')];
  if (q.action) { w.push('a.action=?'); v.push(text(q.action, 'Action')); }
  if (q.userId) { w.push('a.user_id=?'); v.push(id(Number(q.userId))); }
  if (q.before) { w.push('a.id<?'); v.push(id(Number(q.before))); }
  const rows = await db.all(`SELECT a.id,a.at,u.name,a.action,a.entity,a.detail FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE ${w.join(' AND ')} ORDER BY a.id DESC LIMIT ?`, ...v, q.format === 'csv' ? 50000 : config.lists.most);
  if (q.format !== 'csv') return { rows, actions: (await db.all('SELECT DISTINCT action FROM audit_log ORDER BY 1')).map(r => r.action) };
  return { raw: Csv.write([['record', 'time (UTC)', 'person', 'action', 'item', 'detail'], ...rows.map(Object.values)]), type: 'text/csv; charset=utf-8', name: `records-${q.from}-to-${q.to}.csv` };
}
/** Yesterday in a few sentences, with a seal the owner can use later to prove no records were cut off. */
export async function dailySummary(db, shop, seal) {
  const day = addDays(local(shop.timezone).date, -1), t = await db.get(`SELECT COALESCE(SUM(total),0) t, COUNT(*) FILTER (WHERE kind='sale') n FROM sales WHERE local_date=?`, day);
  const before = (await db.get('SELECT COALESCE(SUM(total),0) t FROM sales WHERE local_date=?', addDays(day, -7))).t;
  const cash = await db.get('SELECT COUNT(*) n, COALESCE(SUM(counted-expected),0) d FROM shifts WHERE (closed_at AT TIME ZONE ?)::date=?', shop.timezone, day);
  const s = [`${shop.name}, ${day}`, '', `You took ${gbp(t.t)} from ${t.n} sales${before ? `, ${Math.abs(Math.round(((t.t - before) / before) * 100))}% ${t.t >= before ? 'up on' : 'down on'} the same day last week` : ''}.`];
  if (cash.n) s.push(cash.d ? `Drawers were ${gbp(Math.abs(cash.d))} ${cash.d > 0 ? 'over' : 'short'} in total.` : 'Every drawer matched.');
  const tips = ((await askAdvice(shop))?.tips ?? []).slice(0, 4);
  if (tips.length) s.push('', 'Worth knowing', ...tips.map(i => `- ${i.title}. ${i.why}`));
  if (seal) s.push('', `Record seal: ${seal}`, 'Keep this email. The seal can show later whether records were removed.');
  const change = before ? Math.round(((t.t - before) / before) * 100) : null;
  const view = { pic: 'daily', shop: shop.name, title: `You took ${gbp(t.t)} yesterday`, lead: `${niceDay(day)}${change == null ? '.' : change === 0 ? ', level with the same day last week.' : `, ${Math.abs(change)}% ${change > 0 ? 'up on' : 'down on'} the same day last week.`}`,
    stats: [['Sales', t.n], ['Same day last week', before ? gbp(before) : 'None'], ...(cash.n ? [['Drawers', cash.d ? `${gbp(Math.abs(cash.d))} ${cash.d > 0 ? 'over' : 'short'}` : 'Matched']] : [])],
    tips: tips.map(i => [i.title, i.why]), button: 'Open Stokzo', note: seal ? `Record seal: ${seal}. Keep this email. The seal can show later whether records were removed.` : '' };
  return { day, body: s.join('\n'), view };
}
