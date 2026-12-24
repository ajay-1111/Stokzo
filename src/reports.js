import { fail, local, addDays, oneOf, gbp } from './core.js';
import { isRealDate } from '../public/rules.js';
import { orderList, expiringSoon } from './stock.js';
import { expectedCash } from './sales.js';
import { insights } from './insights.js';
import { niceDay } from './mail.js';

// Sales before VAT, minus the cost of goods. Manual sales have no cost until they are matched.
const COST = 'COALESCE(l.cost,f.cost)';
const FROM = `FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id
  JOIN categories c ON c.id=l.category_id JOIN users u ON u.id=s.user_id LEFT JOIN products p ON p.id=COALESCE(l.product_id,f.product_id)`;
const SUMS = `COALESCE(SUM(l.line_total),0) AS sales, COALESCE(SUM(l.vat),0) AS vat,
  COALESCE(SUM(CASE WHEN ${COST} IS NOT NULL THEN l.line_total-l.vat-${COST} END),0) AS profit,
  COALESCE(SUM(CASE WHEN ${COST} IS NULL THEN l.line_total END),0) AS unmatched`;

const GROUPS = {
  day: 's.local_date', week: `strftime('%G-W%V', s.local_date)`, month: 'substr(s.local_date,1,7)', year: 'substr(s.local_date,1,4)', hour: `printf('%02d:00', s.local_hour)`,
  category: 'c.name', product: 'COALESCE(p.name,l.name)', staff: 'u.name',
};

export function report({ db, shop }, q) {
  if (!isRealDate(q.from) || !isRealDate(q.to) || q.to < q.from) fail('invalid', 'Check the dates');
  const group = oneOf(q.group ?? 'day', 'Group', [...Object.keys(GROUPS), 'payment']);
  const totals = db.get(`SELECT ${SUMS}, COUNT(DISTINCT CASE WHEN s.kind='sale' THEN s.id END) AS transactions ${FROM} WHERE s.shop_id=? AND s.local_date BETWEEN ? AND ?`, shop.id, q.from, q.to);
  const rows = group === 'payment'
    ? db.all(`SELECT CASE p.method WHEN 'cash' THEN 'Cash' WHEN 'card' THEN 'Card' ELSE 'Card (separate machine)' END AS label, SUM(p.amount) AS sales, COUNT(*) AS count FROM payments p JOIN sales s ON s.id=p.sale_id
        WHERE s.shop_id=? AND s.local_date BETWEEN ? AND ? GROUP BY p.method ORDER BY sales DESC`, shop.id, q.from, q.to)
    : db.all(`SELECT ${GROUPS[group]} AS label, SUM(l.qty) AS items, ${SUMS} ${FROM} WHERE s.shop_id=? AND s.local_date BETWEEN ? AND ? GROUP BY 1
        ORDER BY ${['category', 'product', 'staff'].includes(group) ? 'sales DESC' : '1'} LIMIT 1000`, shop.id, q.from, q.to);
  const wages = db.get(`SELECT COALESCE(SUM(gross),0) t FROM payslips WHERE shop_id=? AND status='issued' AND pay_date BETWEEN ? AND ?`, shop.id, q.from, q.to).t;
  const waste = db.get(`SELECT COALESCE(SUM(-m.qty*p.cost),0) t FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE m.shop_id=? AND m.reason IN ('breakage','expired','theft','own_use')
    AND substr(m.at,1,10) BETWEEN ? AND ?`, shop.id, q.from, q.to).t;
  return { from: q.from, to: q.to, group, totals: { ...totals, wages, waste }, rows };
}

export function toCsv(r) {
  const cols = r.group === 'payment' ? ['label', 'count', 'sales'] : ['label', 'items', 'sales', 'vat', 'profit', 'unmatched'];
  const cell = (c, v) => {
    if (c === 'label') { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return `"${s.replaceAll('"', '""')}"`; } // stop spreadsheet formulas
    return ['items', 'count'].includes(c) ? v : (v / 100).toFixed(2);
  };
  const names = { label: r.group, unmatched: 'manual sales with no cost yet' };
  return '\ufeff' + [cols.map(c => `"${names[c] ?? c}"`).join(','), ...r.rows.map(row => cols.map(c => cell(c, row[c])).join(','))].join('\r\n');
}

export function dashboard({ db, shop }) {
  const today = local(shop.timezone).date, last = addDays(today, -7);
  const t = db.get(`SELECT ${SUMS}, COUNT(DISTINCT CASE WHEN s.kind='sale' THEN s.id END) AS transactions ${FROM} WHERE s.shop_id=? AND s.local_date=?`, shop.id, today);
  const before = db.get('SELECT COALESCE(SUM(total),0) t FROM sales WHERE shop_id=? AND local_date=? AND created_at<=?', shop.id, last, new Date(Date.now() - 7 * 864e5).toISOString()).t;
  const shifts = db.all('SELECT s.*, u.name FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.shop_id=? AND s.closed_at IS NULL', shop.id);
  const groups = orderList({ db, shop });
  const attention = [];
  const add = (n, text, view) => n && attention.push({ count: n, text, view });
  add(db.get(`SELECT COUNT(*) n FROM card_attempts WHERE shop_id=? AND status='approved' AND sale_id IS NULL AND created_at<?`, shop.id, new Date(Date.now() - 3e5).toISOString()).n, 'card payments taken with no sale recorded', 'log');
  add(db.get(`SELECT COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id WHERE s.shop_id=? AND l.manual_reason IS NOT NULL AND f.line_id IS NULL`, shop.id).n, 'manual sales to match', 'fix');
  add(db.get(`SELECT COUNT(*) n FROM sales WHERE shop_id=? AND flags<>'' AND local_date>=?`, shop.id, last).n, 'offline sales to check this week', 'log');
  add(db.get(`SELECT COUNT(*) n FROM shifts WHERE shop_id=? AND closed_at>? AND counted<>expected`, shop.id, new Date(Date.now() - 7 * 864e5).toISOString()).n, 'drawer counts that did not match this week', 'log');
  add(db.get(`SELECT COUNT(*) n FROM time_entries WHERE shop_id=? AND ended_at IS NOT NULL AND approved_by IS NULL`, shop.id).n, 'shifts of hours to approve', 'team');
  add(db.get(`SELECT COUNT(*) n FROM print_jobs WHERE shop_id=? AND status IN ('failed','expired') AND expires_at>?`, shop.id, new Date(Date.now() - 864e5).toISOString()).n, 'receipts or drawer openings that failed today', 'setup');
  add(expiringSoon({ db, shop }).length, 'batches expiring within 14 days', 'stock');
  return {
    today, sales: t.sales, vat: t.vat, profit: t.profit, unmatched: t.unmatched, transactions: t.transactions, lastWeek: before,
    hours: db.all('SELECT local_hour AS hour, SUM(total) AS sales FROM sales WHERE shop_id=? AND local_date=? GROUP BY 1 ORDER BY 1', shop.id, today),
    top: db.all(`SELECT COALESCE(p.name,l.name) AS name, SUM(l.qty) AS qty, SUM(l.line_total) AS sales ${FROM} WHERE s.shop_id=? AND s.local_date=? GROUP BY 1 HAVING SUM(l.qty)>0 ORDER BY sales DESC LIMIT 6`, shop.id, today),
    drawers: shifts.map(s => ({ name: s.name, openedAt: s.opened_at, expected: expectedCash(db, s) })),
    working: db.all('SELECT u.name, t.started_at AS since FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.shop_id=? AND t.ended_at IS NULL', shop.id),
    order: groups, attention, insights: insights({ db, shop }),
  };
}

export function logs({ db, shop }) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  return {
    entries: db.all('SELECT e.*, u.name FROM log_entries e JOIN users u ON u.id=e.user_id WHERE e.shop_id=? ORDER BY e.id DESC LIMIT 200', shop.id),
    drawer: db.all('SELECT d.*, u.name FROM drawer_events d JOIN users u ON u.id=d.user_id WHERE d.shop_id=? AND d.at>? ORDER BY d.id DESC', shop.id, since),
    shifts: db.all('SELECT s.*, u.name FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.shop_id=? AND s.closed_at>? ORDER BY s.id DESC', shop.id, since),
    flagged: db.all(`SELECT s.id,s.total,s.flags,s.created_at,u.name FROM sales s JOIN users u ON u.id=s.user_id WHERE s.shop_id=? AND s.flags<>'' ORDER BY s.created_at DESC LIMIT 100`, shop.id),
    cards: db.all(`SELECT id,amount,status,created_at FROM card_attempts WHERE shop_id=? AND sale_id IS NULL AND status IN ('approved','unknown','pending') ORDER BY created_at DESC LIMIT 50`, shop.id),
    audit: db.all('SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.shop_id=? AND a.action NOT IN (\'sale\') ORDER BY a.id DESC LIMIT 100', shop.id),
  };
}

/** Search every record. */
export function auditSearch({ db, shop }, q) {
  if (!isRealDate(q.from) || !isRealDate(q.to)) fail('invalid', 'Check the dates');
  const w = ['a.shop_id=?', 'substr(a.at,1,10) BETWEEN ? AND ?'], v = [shop.id, q.from, q.to];
  if (q.action) { w.push('a.action=?'); v.push(q.action); }
  if (q.userId) { w.push('a.user_id=?'); v.push(Number(q.userId)); }
  const rows = db.all(`SELECT a.id,a.at,u.name,a.action,a.entity,a.detail FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE ${w.join(' AND ')} ORDER BY a.id DESC LIMIT ?`, ...v, q.format === 'csv' ? 50000 : 200);
  if (q.format !== 'csv') return { rows, actions: db.all('SELECT DISTINCT action FROM audit_log WHERE shop_id=? ORDER BY 1', shop.id).map(r => r.action) };
  const cell = x => { const s = String(x ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replaceAll('"', '""')}"`; };
  return { raw: '\ufeff' + [['record', 'time (UTC)', 'person', 'action', 'item', 'detail'], ...rows.map(Object.values)].map(r => r.map(cell).join(',')).join('\r\n'), type: 'text/csv; charset=utf-8', name: `records-${q.from}-to-${q.to}.csv` };
}
/** Yesterday in a few sentences, with a seal the owner can use later to prove no records were cut off. */
export function dailySummary(db, shop, seal) {
  const day = addDays(local(shop.timezone).date, -1), t = db.get(`SELECT COALESCE(SUM(total),0) t, COALESCE(SUM(kind='sale'),0) n FROM sales WHERE shop_id=? AND local_date=?`, shop.id, day);
  const before = db.get('SELECT COALESCE(SUM(total),0) t FROM sales WHERE shop_id=? AND local_date=?', shop.id, addDays(day, -7)).t;
  const cash = db.get('SELECT COUNT(*) n, COALESCE(SUM(counted-expected),0) d FROM shifts WHERE shop_id=? AND substr(closed_at,1,10)=?', shop.id, day);
  const s = [`${shop.name}, ${day}`, '', `You took ${gbp(t.t)} from ${t.n} sales${before ? `, ${Math.abs(Math.round(((t.t - before) / before) * 100))}% ${t.t >= before ? 'up on' : 'down on'} the same day last week` : ''}.`];
  if (cash.n) s.push(cash.d ? `Drawers were ${gbp(Math.abs(cash.d))} ${cash.d > 0 ? 'over' : 'short'} in total.` : 'Every drawer matched.');
  const tips = insights({ db, shop }).slice(0, 4);
  if (tips.length) s.push('', 'Worth knowing', ...tips.map(i => `- ${i.title}. ${i.why}`));
  if (seal) s.push('', `Record seal: ${seal}`, 'Keep this email. The seal can show later whether records were removed.');
  const change = before ? Math.round(((t.t - before) / before) * 100) : null;
  const view = { pic: 'daily', shop: shop.name, title: `You took ${gbp(t.t)} yesterday`, lead: `${niceDay(day)}${change == null ? '.' : change === 0 ? ', level with the same day last week.' : `, ${Math.abs(change)}% ${change > 0 ? 'up on' : 'down on'} the same day last week.`}`,
    stats: [['Sales', t.n], ['Same day last week', before ? gbp(before) : 'None'], ...(cash.n ? [['Drawers', cash.d ? `${gbp(Math.abs(cash.d))} ${cash.d > 0 ? 'over' : 'short'}` : 'Matched']] : [])],
    tips: tips.map(i => [i.title, i.why]), button: 'Open Stokzo', note: seal ? `Record seal: ${seal}. Keep this email. The seal can show later whether records were removed.` : '' };
  return { day, body: s.join('\n'), view };
}
