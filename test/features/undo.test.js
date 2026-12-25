// Undo: once, by the right person, never over somebody else's work, and always leaving both entries in the records.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop } from '../support/TestShop.js';
let t;
before(async () => { t = await TestShop.open({ days: 5 }); });
after(() => t.close());
const undo = (who, id) => t.call(who, `/api/undo/${id}`, {}), row = async (table, id) => (await t.sql(`SELECT * FROM ${table} WHERE id=$1`, id))[0];

test('a count or a write-off comes back, once, and both entries stay', async () => {
  const cola = t.item('Cola').id, had = await t.stock(cola), lost = async () => (await t.sql(`SELECT COALESCE(SUM(qty),0)::int n FROM stock_movements WHERE product_id=$1 AND reason='breakage'`, cola))[0].n, was = await lost();
  const r = await t.call('staff', '/api/stock/adjust', { productId: cola, reason: 'breakage', qty: 3 }); assert.ok(r.undo); assert.equal(await t.stock(cola), had - 3);
  const both = await Promise.all([undo('staff', r.undo), undo('staff', r.undo)]); assert.deepEqual(both.map(x => x.status).sort(), [200, 409]); assert.equal(await t.stock(cola), had); assert.equal(await lost(), was, 'losses add up to the truth'); assert.equal((await t.sql(`SELECT COUNT(*)::int n FROM audit_log WHERE action='undone'`))[0].n, 1);
  const c = await t.call('staff', '/api/stock/adjust', { productId: cola, reason: 'count', qty: 7 }); await t.sell('manager', [{ productId: cola, qty: 2 }]); await undo('staff', c.undo); assert.equal(await t.stock(cola), had - 2, 'the sale made in between still counts');
});
test('a delivery: stock, costs, dates and the order all go back', async () => {
  const m = t.item('Merlot').id, before = await row('products', m), had = await t.stock(m), o = await t.call('manager', '/api/orders', { lines: [{ productId: m, qty: 12 }] }); await t.call('manager', '/api/orders/send', { id: o.id });
  const r = await t.call('manager', '/api/orders/receive', { id: o.id, lines: [{ productId: m, qty: 12, cost: before.cost + 50, expiresOn: '2027-01-02' }] }); assert.ok(r.undo, JSON.stringify(r)); assert.equal((await row('purchase_orders', o.id)).status, 'received'); assert.equal((await undo('manager', r.undo)).ok, true);
  assert.equal(await t.stock(m), had); assert.equal((await row('products', m)).cost, before.cost); assert.equal((await row('purchase_orders', o.id)).status, 'sent'); assert.equal((await t.sql('SELECT received FROM order_lines WHERE order_id=$1', o.id))[0].received, 0); assert.equal((await t.sql('SELECT COUNT(*)::int n FROM batches WHERE product_id=$1 AND cleared=0 AND expires_on=$2', m, '2027-01-02'))[0].n, 0);
});
test('prices, one or many, offers, suppliers, cancelled orders and shifts', async () => {
  const list = (await t.call('owner', '/api/products')).list, [a, b] = list, r = await t.call('owner', '/api/products/change', { items: [{ id: a.id, price: a.price + 10 }, { id: b.id, name: 'Something else', stock: b.stock + 5 }] });
  await undo('owner', r.undo); const now = (await t.call('owner', '/api/products')).list; for (const p of [a, b]) { const n = now.find(x => x.id === p.id); assert.deepEqual([n.name, n.price, n.stock], [p.name, p.price, p.stock]); }
  const again = await t.call('owner', '/api/products/change', { items: [{ id: a.id, price: 999 }] }); await t.call('owner', '/api/products/change', { items: [{ id: a.id, price: 888 }] }); const late = await undo('owner', again.undo); assert.equal(late.code, 'changed'); assert.equal((await row('products', a.id)).price, 888, 'a later change is never lost');
  const d = await t.call('owner', '/api/deals', { name: 'Two for less', qty: 2, price: 300, productIds: [t.item('Cola').id] }); await undo('owner', d.undo); assert.equal((await row('deals', d.id)).active, 0); const [s] = (await t.call('owner', '/api/suppliers')).list, sv = await t.call('owner', '/api/suppliers', { id: s.id, name: 'Wrong name', leadDays: 9 }); await undo('owner', sv.undo); assert.equal((await row('suppliers', s.id)).name, s.name);
  const o = await t.call('manager', '/api/orders', { lines: [{ productId: a.id, qty: 1 }] }), x = await t.call('manager', '/api/orders/cancel', { id: o.id }); await undo('manager', x.undo); assert.equal((await row('purchase_orders', o.id)).status, 'draft');
  const at = h => new Date(Date.now() + h * 36e5).toISOString(), shift = await t.call('owner', '/api/rota', { userId: t.d.staff, startsAt: at(50), endsAt: at(54), note: 'Late' }), gone = await t.call('owner', '/api/rota/remove', { id: shift.id }); assert.ok(gone.undo, JSON.stringify(gone)); await undo('owner', gone.undo); assert.equal((await t.sql(`SELECT COUNT(*)::int n FROM rota WHERE note='Late'`))[0].n, 1);
  const n = await t.call('owner', '/api/products', { name: 'Mistake', categoryId: a.categoryId, price: 100, codes: [] }); await undo('owner', n.undo); assert.equal((await row('products', n.id)).active, 0);
});
test('only the right people can undo, and only for a day', async () => {
  const cola = t.item('Cola').id, r = await t.call('manager', '/api/stock/adjust', { productId: cola, reason: 'theft', qty: 1 }); assert.equal((await undo('staff', r.undo)).status, 403, 'not somebody else’s work'); assert.equal((await undo('nobody', r.undo)).status, 401); assert.ok(!(await t.call('staff', '/api/undo')).list.some(u => u.id === r.undo)); assert.ok((await t.call('owner', '/api/undo')).list.some(u => u.id === r.undo && !u.mine));
  const price = await t.call('owner', '/api/products/change', { items: [{ id: cola, price: 321 }] }); assert.equal((await undo('staff', price.undo)).status, 403); const mine = await t.call('staff', '/api/stock/adjust', { productId: cola, reason: 'breakage', qty: 1 }), u = (await t.call('owner', '/api/staff')).list.find(x => x.id === t.d.staff);
  await t.call('owner', '/api/staff', { ...u, perms: { ...u.perms, adjust: false } }); assert.equal((await undo('staff', mine.undo)).status, 403, 'the permission was taken away since'); await t.sql(`UPDATE undoable SET at=now()-interval '2 days' WHERE id=$1`, r.undo); assert.equal((await undo('owner', r.undo)).status, 404); assert.equal((await undo('owner', 99999999)).status, 404);
});
test('older sales come a page at a time, without gaps or repeats', async () => {
  const first = (await t.call('staff', '/api/sales')).list; assert.ok(first.length > 30); const cut = first[9].created_at, rest = (await t.call('staff', `/api/sales?before=${encodeURIComponent(cut)}`)).list; assert.deepEqual(rest.slice(0, 5).map(s => s.id), first.filter(s => s.created_at < cut).slice(0, 5).map(s => s.id)); assert.equal((await t.call('staff', '/api/sales?before=junk')).status, 400);
});
