// Quick counts, and when missing stock probably went. A count that is wrong says when: some time since the last count that was right.
import { config } from '../shared/Config.js';
import { fromNow, local } from '../shared/Clock.js';
import { costOf, demandList } from './stock.js';

const C = config.counts;
/** A handful of things worth counting today: dear, quick to sell, missing before, and not counted lately. */
export async function toCount({ db, shop }) {
  const past = new Map((await db.all(`SELECT product_id, MAX(at) FILTER (WHERE reason='count') AS counted, COUNT(*) FILTER (WHERE reason='theft' OR (reason='count' AND qty<0)) AS lost FROM stock_movements WHERE reason IN ('count','theft') AND at>=? GROUP BY 1`, fromNow({ days: -C.lookBackDays }))).map(r => [r.product_id, r])), rest = fromNow({ days: -C.restDays });
  const seen = new Set((await db.all(`SELECT DISTINCT entity FROM audit_log WHERE action='stock_adjusted' AND at>=? AND detail LIKE '%"count"%'`, rest)).map(r => Number(r.entity))); // a count that was right moves no stock, but is still written down
  return (await demandList(db, shop.id)).filter(p => p.stock > 0 && !seen.has(p.id)).map(p => ({ id: p.id, name: p.name, soldBy: p.sold_by, stock: p.stock, counted: past.get(p.id)?.counted ?? null, lost: past.get(p.id)?.lost ?? 0, score: (1 + (past.get(p.id)?.lost ?? 0) * 2) * Math.sqrt(p.price + 1) * (1 + Math.min(5, p.perDay)) })).sort((a, b) => b.score - a.score).slice(0, C.aDay).map(({ score, ...p }) => p);
}
/** Every time stock went missing lately: the gap it happened in, and which hours come up again and again. */
export async function missing({ db, shop }) {
  const counts = await db.all(`SELECT m.id,m.product_id,p.name,p.sold_by,p.cost,m.qty,m.at,m.reason FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE m.at>=? AND m.qty<0 AND m.reason IN ('count','theft') AND m.note IS DISTINCT FROM 'Undone' ORDER BY m.at DESC LIMIT 200`, fromNow({ days: -C.lookBackDays }));
  const checks = await db.all(`SELECT entity,at FROM audit_log WHERE action='stock_adjusted' AND at>=? ORDER BY id`, fromNow({ days: -C.lookBackDays * 2 })), open = (await db.all('SELECT DISTINCT local_hour h FROM sales WHERE local_date>=?', fromNow({ days: -config.stock.demandDays }).slice(0, 10))).map(r => r.h), by = Array(24).fill(0);
  const list = counts.map(c => { const before = checks.filter(k => Number(k.entity) === c.product_id && Date.parse(k.at) < Date.parse(c.at) - 5000).at(-1)?.at ?? null; // it was right then
    const hours = []; if (before) for (let t = Date.parse(before); t < Date.parse(c.at) && hours.length < 24 * 31; t += 36e5) { const h = local(shop.timezone, new Date(t)).hour; if (!open.length || open.includes(h)) hours.push(h); }
    for (const h of hours) by[h] += 1 / hours.length; return { id: c.id, name: c.name, soldBy: c.sold_by, qty: -c.qty, value: costOf(c.cost, -c.qty, c.sold_by), from: before, to: c.at, hours: hours.length }; });
  const narrow = list.filter(l => l.hours && l.hours <= 48), top = Math.max(...by); return { list, toCount: await toCount({ db, shop }), narrow: narrow.length, hours: by.map((n, hour) => ({ hour, share: top ? Math.round((n / top) * 100) : 0 })).filter(h => h.share > 0), watch: narrow.length > 1 ? by.map((n, h) => [n, h]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]).sort((a, b) => a - b) : [] };
}
