// The owner's money: bills, where money was lost, whether next month's bills can be paid, and trying a change before making it.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, flag, id, int, oneOf, text } from '../shared/Validator.js';
import { addDays, addMonths, local, now, daysBetween } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { vatInside } from '../../shared/rules.js';
import { settings } from './settings.js';
import { minimumWage } from './people.js';

const B = config.bills;
/** The next date of something that repeats. */
export const nextDate = (day, how) => (how === 'weekly' ? addDays(day, 7) : addMonths(day, { monthly: 1, quarterly: 3, yearly: 12 }[how]));
/** Bills to pay, and those paid lately. */
export async function bills({ db, shop }) {
  const today = local(shop.timezone).date, list = await db.all(`SELECT b.id,b.category,b.name,b.amount,b.vat,b.bill_date AS "billDate",b.due_on AS "dueOn",b.paid_on AS "paidOn",b.repeats,s.name AS supplier,b.supplier_id AS "supplierId" FROM bills b LEFT JOIN suppliers s ON s.id=b.supplier_id WHERE b.removed_at IS NULL ORDER BY b.paid_on DESC NULLS FIRST, b.due_on LIMIT ?`, config.lists.most), open = list.filter(b => !b.paidOn);
  return { today, categories: B.categories, list, owed: open.reduce((t, b) => t + b.amount, 0), late: open.filter(b => b.dueOn < today).length, soon: open.filter(b => b.dueOn >= today && b.dueOn <= addDays(today, B.soonDays)).length };
}
/** Add a bill or change one that is not paid yet. */
export async function saveBill({ db, shop, user }, b) {
  const amount = int(b.amount, 'Amount', { min: 1 }), day = date(b.billDate, 'Bill date'), v = [oneOf(b.category, 'Kind', Object.keys(B.categories)), text(b.name, 'Who it is from', { max: 80 }), b.supplierId ? (await db.get('SELECT id FROM suppliers WHERE id=?', id(b.supplierId)))?.id ?? fail('invalid', 'Supplier not found') : null, amount, int(b.vat ?? 0, 'VAT', { max: amount }), day, date(b.dueOn ?? day, 'Pay by'), oneOf(b.repeats ?? 'none', 'Repeats', ['none', 'weekly', 'monthly', 'quarterly', 'yearly'])];
  return db.tx(async () => {
    let key = b.id == null ? null : id(b.id);
    if (key != null) { if (!await db.run('UPDATE bills SET category=?,name=?,supplier_id=?,amount=?,vat=?,bill_date=?,due_on=?,repeats=? WHERE id=? AND paid_on IS NULL AND removed_at IS NULL', ...v, key)) fail('paid', 'A paid bill cannot be changed. Mark it as not paid first.', 409); }
    else key = await db.insert('INSERT INTO bills (category,name,supplier_id,amount,vat,bill_date,due_on,repeats,shop_id,user_id) VALUES (?,?,?,?,?,?,?,?,?,?)', ...v, shop.id, user.id);
    await audit(db, shop.id, user.id, b.id == null ? 'bill_added' : 'bill_changed', key, { amount, dueOn: v[6] }); return { id: key };
  });
}
/** Mark a bill as paid or not paid. Paying one that repeats makes the next one. */
export async function payBill({ db, shop, user }, b) {
  return db.tx(async () => {
    const x = await db.get('SELECT * FROM bills WHERE id=? AND removed_at IS NULL FOR UPDATE', id(b.id)) ?? fail('missing', 'Bill not found', 404), paid = flag(b.paid); if (!!x.paid_on === paid) return { ok: true };
    await db.run('UPDATE bills SET paid_on=? WHERE id=?', paid ? local(shop.timezone).date : null, x.id);
    if (x.repeats !== 'none') { const due = nextDate(x.due_on, x.repeats), next = await db.get('SELECT id FROM bills WHERE name=? AND category=? AND due_on=? AND removed_at IS NULL', x.name, x.category, due); // undoing also takes the next one away again
      if (paid && !next) await db.run('INSERT INTO bills (shop_id,category,name,supplier_id,amount,vat,bill_date,due_on,repeats,user_id) VALUES (?,?,?,?,?,?,?,?,?,?)', shop.id, x.category, x.name, x.supplier_id, x.amount, x.vat, nextDate(x.bill_date, x.repeats), due, x.repeats, user.id); else if (!paid && next) await db.run('UPDATE bills SET removed_at=now() WHERE id=? AND paid_on IS NULL', next.id); }
    await audit(db, shop.id, user.id, paid ? 'bill_paid' : 'bill_not_paid', x.id, { amount: x.amount }); return { ok: true };
  });
}
/** Take a bill off the list. It stays in the records. */
export async function dropBill({ db, shop, user }, b) { if (!await db.run('UPDATE bills SET removed_at=now() WHERE id=? AND paid_on IS NULL AND removed_at IS NULL', id(b.id))) fail('paid', 'Only a bill that is not paid can be removed', 409); await audit(db, shop.id, user.id, 'bill_removed', id(b.id)); return { ok: true }; }
/** What running the shop cost between two dates, without VAT: every bill except stock, tax and loans, which are counted elsewhere. */
export const overheads = async (db, from, to) => (await db.get('SELECT COALESCE(SUM(amount-vat),0) t FROM bills WHERE removed_at IS NULL AND NOT category=ANY(?) AND bill_date BETWEEN ? AND ?', B.notCosts, from, to)).t;

/** What a stock movement was worth, at cost. */
const WORTH = `CASE p.sold_by WHEN 'weight' THEN round(-m.qty*p.cost/1000.0) ELSE -m.qty*p.cost END`;
/** Every way money leaked between two dates, biggest first. */
async function leaks(db, zone, from, to) {
  const moved = Object.fromEntries((await db.all(`SELECT m.reason AS k, SUM(${WORTH})::bigint AS amount, COUNT(*) AS n FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE m.reason IN ('theft','expired','breakage','own_use','count') AND (m.at AT TIME ZONE ?)::date BETWEEN ? AND ? GROUP BY 1`, zone, from, to)).map(r => [r.k, r]));
  const drawer = await db.get('SELECT COALESCE(SUM(expected-counted),0) amount, COUNT(*) FILTER (WHERE expected<>counted) n FROM shifts WHERE (closed_at AT TIME ZONE ?)::date BETWEEN ? AND ?', zone, from, to);
  const claims = await db.get(`SELECT COALESCE(SUM(amount),0) amount, COUNT(*) n FROM supplier_claims WHERE status<>'credited' AND (at AT TIME ZONE ?)::date BETWEEN ? AND ?`, zone, from, to);
  const typed = await db.get(`SELECT COALESCE(SUM(p.price*l.qty-l.line_total),0) amount, COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN manual_fixes f ON f.line_id=l.id JOIN products p ON p.id=f.product_id WHERE p.sold_by='each' AND l.line_total<p.price*l.qty AND s.local_date BETWEEN ? AND ?`, from, to);
  const cut = await db.get('SELECT COALESCE(SUM((r.was-r.price)*l.qty),0) amount, COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN reductions r ON r.id=l.reduction_id WHERE s.local_date BETWEEN ? AND ?', from, to);
  const binned = await db.get(`SELECT COALESCE(SUM(round(o.cost*-l.qty/o.qty::numeric)),0)::bigint amount, COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN sale_lines o ON o.id=l.refund_line WHERE s.kind='refund' AND l.cost=0 AND o.cost>0 AND s.local_date BETWEEN ? AND ?`, from, to);
  const row = (key, label, r, view) => ({ key, label, amount: Math.max(0, Number(r?.amount ?? 0)), count: Number(r?.n ?? 0), view });
  return [row('missing', 'Missing when counted', moved.count, 'helpers/counts'), row('theft', 'Stolen, written down by staff', moved.theft, 'helpers/counts'), row('expired', 'Out of date', moved.expired, 'helpers/rescue'), row('breakage', 'Broken', moved.breakage, 'stock'), row('own_use', 'Taken for own use', moved.own_use, 'stock'), row('drawer', 'Drawers that were short', drawer, 'log'), row('deliveries', 'Deliveries short or too dear, not refunded', claims, 'helpers/deliveries'), row('typed', 'Typed in for less than the price', typed, 'fix'), row('returned', 'Refunded and not put back', binned, 'log'), row('reduced', 'Price cuts to clear dates', cut, 'helpers/rescue')].filter(r => r.amount).sort((a, b) => b.amount - a.amount);
}
/** Where money went between two dates, compared with the same number of days before. */
export async function losses({ db, shop }, q) {
  const from = date(q.from, 'From'), to = date(q.to, 'To'); if (from > to) fail('invalid', 'Check the dates'); const days = daysBetween(from, to), sum = l => l.reduce((t, r) => t + r.amount, 0);
  const list = await leaks(db, shop.timezone, from, to), before = sum(await leaks(db, shop.timezone, addDays(from, -days), addDays(from, -1))), sales = (await db.get('SELECT COALESCE(SUM(total),0) t FROM sales WHERE local_date BETWEEN ? AND ?', from, to)).t, total = sum(list);
  return { from, to, days, list, total, perDay: Math.round(total / days), before, sales, share: sales > 0 ? Math.round((total / sales) * 1000) / 10 : 0 };
}

/** The usual takings, stock cost and services for each day of the week, learned from the last few weeks. */
async function usual(db, today) {
  const n = config.cash.learnDays, from = addDays(today, -n), rows = await db.all(`SELECT s.local_date AS day, SUM(p.amount) AS got FROM payments p JOIN sales s ON s.id=p.sale_id WHERE p.method IN ('cash','card','card_unlinked') AND s.local_date>=? AND s.local_date<? GROUP BY 1`, from, today), by = Array(7).fill(0), weekday = d => new Date(d).getUTCDay();
  for (const r of rows) by[weekday(r.day)] += r.got; const first = (await db.get('SELECT MIN(local_date) d FROM sales')).d, seen = first ? Math.min(n, Math.max(1, daysBetween(first, today) - 1)) : n, weeks = seen / 7;
  const c = await db.get('SELECT COALESCE(SUM(l.cost),0) cost, COALESCE(SUM(l.vat),0) vat, COALESCE(SUM(round(l.cost*l.vat_rate/100.0)),0)::bigint "costVat" FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE s.local_date>=? AND s.local_date<?', from, today), x = (await db.get(`SELECT COALESCE(SUM(x.amount),0) t FROM sale_extras x JOIN sales s ON s.id=x.sale_id WHERE x.kind IN ('service','deposit') AND s.local_date>=? AND s.local_date<?`, from, today)).t;
  return { takings: by.map(t => Math.round(t / Math.max(1, weeks))), stock: Math.round((c.cost + c.costVat) / seen), vat: Math.round((c.vat - c.costVat) / seen), others: Math.round(x / seen), weekday, ready: rows.length > 0 };
}
/** Day by day: the money in the bank if things go on as usual, and the first day it runs out. */
export async function cashAhead({ db, shop }) {
  const C = config.cash, s = (await settings(db, shop.id)).cash, today = local(shop.timezone).date; if (s.balance == null) return { ready: false, today };
  const u = await usual(db, today), end = addDays(today, C.days), wages = (await db.get(`SELECT COALESCE(SUM(gross),0) t FROM payslips WHERE status='issued' AND pay_date>=?`, addDays(today, -C.wageDays))).t, outs = [];
  const add = (day, name, amount) => amount > 0 && day <= end && outs.push({ day: day < today ? today : day, name, amount: Math.round(amount) });
  for (const b of await db.all('SELECT name,amount,due_on,repeats FROM bills WHERE paid_on IS NULL AND removed_at IS NULL')) for (let d = b.due_on; d <= end; d = nextDate(d, b.repeats)) { add(d, b.name, b.amount); if (b.repeats === 'none') break; }
  for (let i = 1; i <= C.days; i++) { const d = addDays(today, i); if (u.weekday(d) === 5) add(d, 'Wages', (wages / C.wageDays) * 7); if (u.weekday(d) === 1) { add(d, 'Stock, as you usually buy', u.stock * 7); add(d, 'Lottery, PayPoint and deposits you collected', u.others * 7); } }
  if (s.vatMonth) for (let k = -4; k <= 3; k++) { const m = addMonths(`${today.slice(0, 7)}-01`, k); if (Number(m.slice(5, 7)) % 3 === s.vatMonth % 3) { const quarterEnd = addDays(addMonths(m, 1), -1), due = addDays(quarterEnd, C.vatDueDays); if (due > today) add(due, 'VAT, a rough figure', u.vat * 91); } }
  // The bank figure may have been typed some days ago, so bring it up to today first.
  let money = s.balance, low = null, short = null; for (let d = s.asOf; d < today && daysBetween(d, today) < C.days; d = addDays(d, 1)) money += u.takings[u.weekday(d)] - u.stock - Math.round(wages / C.wageDays) - u.others;
  const days = []; for (let i = 0; i <= C.days; i++) { const d = addDays(today, i), out = outs.filter(o => o.day === d); if (i) money += u.takings[u.weekday(d)]; for (const o of out) money -= o.amount; days.push({ day: d, balance: money, in: i ? u.takings[u.weekday(d)] : 0, out }); if (!low || money < low.balance) low = { day: d, balance: money }; if (money < 0 && !short) short = d; }
  return { ready: true, learned: u.ready, today, asOf: s.asOf, balance: s.balance, days, low, short, big: outs.sort((a, b) => a.day.localeCompare(b.day)).filter(o => o.amount > 0) };
}

/** See what a change could do to profit, before making it. Nothing is saved. */
export async function tryIt({ db, shop }, b) {
  const kind = oneOf(b.kind, 'What to try', ['price', 'wage', 'hour']), T = config.tryIt, today = local(shop.timezone).date, n = config.cash.learnDays, from = addDays(today, -n), month = 365.25 / 12;
  if (kind === 'price') {
    const p = await db.get('SELECT p.*,c.vat_rate,c.rule FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=?', id(b.productId)) ?? fail('invalid', 'Choose a product'), price = int(b.price, 'New price', { min: 1 }), s = await db.get(`SELECT COALESCE(SUM(sold),0) q FROM product_days WHERE product_id=? AND day>=?`, p.id, from);
    const unit = p.sold_by === 'weight' ? 1000 : 1, sold = (s.q / unit / n) * month, change = (price - p.price) / p.price, fewer = b.fewer == null ? Math.min(100, Math.max(-100, Math.round(change * T.elasticity * 100))) : int(b.fewer, 'Fewer sold', { min: -100, max: 100 });
    const each = x => x - vatInside(x, p.vat_rate) - p.cost, before = sold * each(p.price), after = sold * (1 - fewer / 100) * each(price), even = each(price) > 0 ? Math.round((1 - each(p.price) / each(price)) * 100) : null;
    return { kind, name: p.name, sold: Math.round(sold * 10) / 10, fewer, before: Math.round(before), after: Math.round(after), change: Math.round(after - before), breakEven: change > 0 ? even : null, belowFloor: !!config.age.rules[p.rule]?.floorPrice && price < p.floor_price, overMarked: !!p.marked_price && price > p.marked_price };
  }
  const people = await db.all(`SELECT u.id,u.name,u.pay_rate,u.wage_band,COALESCE(SUM(GREATEST(0,EXTRACT(EPOCH FROM (t.ended_at-t.started_at))/3600-t.break_minutes/60.0)),0)::float8 AS hours FROM people u LEFT JOIN time_entries t ON t.user_id=u.id AND t.ended_at IS NOT NULL AND t.started_at>=? WHERE u.active=1 AND u.pay_type='hourly' GROUP BY 1,2,3,4 ORDER BY 2`, `${from}T00:00:00Z`);
  if (kind === 'wage') {
    const next = config.pay.minimumWage.map(w => w.from).filter(d => d > today).sort()[0], more = b.toMinimum ? null : int(b.more, 'More an hour', { min: -5000, max: 5000 }); if (b.toMinimum && !next) fail('none', 'The next minimum wage is not known yet', 409);
    const list = people.map(p => { const rate = b.toMinimum ? Math.max(p.pay_rate, minimumWage(p.wage_band, next)) : p.pay_rate + more; return { name: p.name, hours: Math.round((p.hours / n) * 7 * 10) / 10, was: p.pay_rate, rate, cost: Math.round((p.hours / n) * month * (rate - p.pay_rate)) }; }), cost = list.reduce((t, x) => t + x.cost, 0);
    return { kind, from: b.toMinimum ? next : null, list, change: -cost };
  }
  const hour = int(b.hour, 'Hour', { max: 23 }), staff = int(b.staff ?? 1, 'People working', { min: 0, max: 20 }), open = flag(b.open), at = await db.all('SELECT s.local_hour AS h, COALESCE(SUM(l.line_total-l.vat-COALESCE(l.cost,0)),0) AS profit, COUNT(DISTINCT s.local_date) AS days FROM sales s JOIN sale_lines l ON l.sale_id=s.id WHERE s.local_date>=? AND s.local_date<? GROUP BY 1', from, today);
  const near = open ? at.filter(x => x.h !== hour).sort((x, y) => Math.abs(x.h - hour) - Math.abs(y.h - hour))[0] : at.find(x => x.h === hour), paid = people.filter(p => p.pay_rate), rate = paid.length ? paid.reduce((t, p) => t + p.pay_rate, 0) / paid.length : 0, part = open ? int(b.part ?? T.nextHour, 'Share of the nearest hour', { max: 200 }) / 100 : 1, earn = near ? (near.profit / n) * month * part : 0, wage = rate * staff * month;
  return { kind, hour, open, near: near?.h ?? null, earn: Math.round(earn), wage: Math.round(wage), rate: Math.round(rate), change: Math.round(open ? earn - wage : wage - earn) };
}
