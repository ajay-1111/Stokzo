// Newspapers and magazines: what came this morning, what is left tonight, and the money the supplier owes for what goes back.
import { fail } from '../shared/errors.js';
import { date, id, int, list } from '../shared/Validator.js';
import { addDays, local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { moveStock } from './stock.js';

/** One day's papers: delivered, sold, sent back and the credit due. */
export async function papers({ db, shop }, b, _, q) {
  const today = local(shop.timezone).date, day = q?.day ? date(q.day, 'Day') : today, from = addDays(day, -6);
  const rows = await db.all(`SELECT p.id,p.name,p.price,p.cost,COALESCE(d.delivered,0) AS delivered,COALESCE(d.returned,0) AS returned,COALESCE((SELECT SUM(l.qty) FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE l.product_id=p.id AND s.local_date=?),0)::int AS sold,COALESCE(k.qty,0) AS stock FROM products p LEFT JOIN paper_days d ON d.product_id=p.id AND d.day=? LEFT JOIN stock_levels k ON k.product_id=p.id WHERE p.daily=1 AND p.active=1 ORDER BY p.name`, day, day);
  const week = await db.get('SELECT COALESCE(SUM(d.delivered*p.cost),0) AS billed,COALESCE(SUM(d.returned*p.cost),0) AS credit FROM paper_days d JOIN products p ON p.id=d.product_id WHERE d.day BETWEEN ? AND ?', from, day);
  return { today, day, from, list: rows.map(r => ({ ...r, credit: r.returned * r.cost })), credit: rows.reduce((t, r) => t + r.returned * r.cost, 0), week: { billed: Number(week.billed), credit: Number(week.credit) } };
}
/** Save the day's numbers. Changing one later moves only the difference in stock. */
export async function savePapers({ db, shop, user }, b) {
  const day = date(b.day, 'Day'); if (day > local(shop.timezone).date) fail('invalid', 'That day has not come yet');
  return db.tx(async () => {
    for (const l of list(b.lines, 'Papers')) {
      const p = await db.get('SELECT id,name FROM products WHERE id=? AND daily=1', id(l.productId)) ?? fail('invalid', 'That is not a newspaper'), delivered = int(l.delivered, `${p.name}: delivered`, { max: 9999 }), returned = int(l.returned, `${p.name}: sent back`, { max: 9999 }), old = await db.get('SELECT * FROM paper_days WHERE product_id=? AND day=? FOR UPDATE', p.id, day) ?? { delivered: 0, returned: 0 }; if (returned > delivered) fail('invalid', `${p.name}: more went back than came`, 409);
      if (delivered !== old.delivered) await moveStock(db, shop.id, [{ productId: p.id, qty: delivered - old.delivered }], 'delivery', `papers ${day}`, user.id); if (returned !== old.returned) await moveStock(db, shop.id, [{ productId: p.id, qty: old.returned - returned }], 'return_to_supplier', `papers ${day}`, user.id);
      await db.run('INSERT INTO paper_days (shop_id,product_id,day,delivered,returned,user_id) VALUES (?,?,?,?,?,?) ON CONFLICT (product_id,day) DO UPDATE SET delivered=EXCLUDED.delivered,returned=EXCLUDED.returned,user_id=EXCLUDED.user_id,at=now()', shop.id, p.id, day, delivered, returned, user.id);
    }
    await audit(db, shop.id, user.id, 'papers_saved', day, { lines: b.lines.length }); return { ok: true };
  });
}
