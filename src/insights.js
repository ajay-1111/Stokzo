// Things worth knowing, worked out from the shop's own figures. Each one says why it appeared.
// Patterns about people are a reason to ask, never proof of anything.
import { gbp, local, addDays } from './core.js';
import { demandList } from './stock.js';
const ago = d => new Date(Date.now() - d * 864e5).toISOString();
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function insights({ db, shop }) {
  const out = [], add = (level, title, why, view) => out.push({ level, title, why, view });
  const today = local(shop.timezone).date;

  // Tomorrow, from the last four of the same weekday
  const tomorrow = addDays(today, 1), same = [7, 14, 21, 28].map(d => addDays(tomorrow, -d));
  const past = db.all(`SELECT local_date d, SUM(total) t FROM sales WHERE shop_id=? AND local_date IN (?,?,?,?) GROUP BY 1`, shop.id, ...same);
  if (past.length >= 3 && !/-(12-2[4-6]|12-31|01-01)$/.test(tomorrow)) { // no ordinary forecast around Christmas and New Year
    const avg = Math.round(past.reduce((s, r) => s + r.t, 0) / past.length);
    const busy = db.get(`SELECT local_hour h, SUM(total) t FROM sales WHERE shop_id=? AND local_date IN (?,?,?,?) GROUP BY 1 ORDER BY t DESC LIMIT 1`, shop.id, ...same);
    add('info', `Expect about ${gbp(avg)} tomorrow`, `That is the average of your last ${past.length} ${DAY[new Date(tomorrow).getUTCDay()]}s. The busiest hour is usually ${busy.h}:00. Holidays and weather are not included.`, 'reports');
  }
  // Running out before a delivery could arrive
  const list = demandList(db, shop.id);
  const soon = list.filter(p => p.perDay > 0 && p.stock > 0 && p.stock / p.perDay < p.lead_days);
  if (soon.length) add('act', `${soon.length === 1 ? soon[0].name : `${soon.length} products`} will run out before a delivery can arrive`, soon.slice(0, 5).map(p => `${p.name}: ${p.stock} left, sells ${p.perDay} a day, ${p.lead_days} day${p.lead_days === 1 ? '' : 's'} to deliver`).join('. ') + '.', 'stock');
  const minus = list.filter(p => p.stock < 0);
  if (minus.length) add('act', `Stock is below zero for ${minus.length} product${minus.length === 1 ? '' : 's'}`, `Usually a delivery was not booked in: ${minus.slice(0, 5).map(p => p.name).join(', ')}.`, 'stock');
  // Money sitting on the shelf
  const dead = list.filter(p => p.stock > 0 && p.cost > 0 && !p.sold && p.first_at < ago(45)), tied = dead.reduce((s, p) => s + p.stock * p.cost, 0);
  if (dead.length) add('info', `${gbp(tied)} is tied up in stock that has not sold in 28 days`, `Consider an offer on ${dead.slice(0, 5).map(p => p.name).join(', ')}.`, 'stock');
  // Thin margins
  const thin = list.filter(p => { const net = p.price / (1 + p.vat_rate / 100); return p.cost > 0 && net > 0 && (net - p.cost) / net < 0.1; });
  if (thin.length) add('act', `${thin.length} product${thin.length === 1 ? ' makes' : 's make'} less than 10% margin`, `Check the price or cost of ${thin.slice(0, 5).map(p => p.name).join(', ')}.`, 'stock');
  // Scanner and missing products
  const m = db.all(`SELECT l.manual_reason r, COUNT(*) n FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE s.shop_id=? AND s.kind='sale' AND l.manual_reason IN ('scanner','damaged') AND s.created_at>? GROUP BY 1`, shop.id, ago(7));
  const bad = m.reduce((s, r) => s + r.n, 0);
  if (bad >= 5) add('act', 'The scanner may need attention', `${bad} sales this week were typed in because it would not read. Clean the glass, then try the scanner test.`, 'setup');
  for (const r of db.all(`SELECT l.barcode b, COUNT(*) n, MAX(l.name) name FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id
      WHERE s.shop_id=? AND l.barcode IS NOT NULL AND f.line_id IS NULL AND s.created_at>? GROUP BY 1 HAVING n>=3 ORDER BY n DESC LIMIT 2`, shop.id, ago(30))) add('act', `Add barcode ${r.b} as a product`, `It has been sold ${r.n} times without being on the system.`, 'fix');
  // People: only when well above everyone else and there is enough to compare
  const compare = (rows, title, why) => {
    const sum = rows.reduce((a, r) => ({ n: a.n + r.n, of: a.of + r.of }), { n: 0, of: 0 });
    for (const r of rows) { const others = (sum.n - r.n) / Math.max(1, sum.of - r.of); if (r.n >= 5 && r.of >= 20 && sum.of - r.of >= 20 && r.n / r.of > Math.max(0.02, others * 3)) add('look', title(r), why(r), 'log'); }
  };
  compare(db.all(`SELECT u.name, SUM(s.kind='refund') n, SUM(s.kind='sale') "of" FROM sales s JOIN users u ON u.id=s.user_id WHERE s.shop_id=? AND s.created_at>? GROUP BY s.user_id`, shop.id, ago(30)),
    r => `More refunds than usual on ${r.name}’s shifts`, r => `${r.n} refunds in ${r.of} sales over 30 days, over three times the rate of others. There may be a simple reason, so ask.`);
  compare(db.all(`SELECT u.name, (SELECT COUNT(*) FROM drawer_events d WHERE d.user_id=u.id AND d.kind='no_sale' AND d.at>?) n, COUNT(*) "of" FROM sales s JOIN users u ON u.id=s.user_id WHERE s.shop_id=? AND s.created_at>? GROUP BY u.id`, ago(30), shop.id, ago(30)),
    r => `The drawer is opened without a sale more often on ${r.name}’s shifts`, r => `${r.n} times in 30 days. It may just be a busy till for giving change.`);
  const short = db.get('SELECT COUNT(*) n, COALESCE(SUM(expected-counted),0) t FROM shifts WHERE shop_id=? AND closed_at>? AND counted<expected', shop.id, ago(14));
  if (short.n >= 3) add('look', `Drawers have been short ${short.n} times in two weeks`, `The total is ${gbp(short.t)}. Check change-giving and safe drops.`, 'log');
  const order = { act: 0, look: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]).slice(0, 8);
}
