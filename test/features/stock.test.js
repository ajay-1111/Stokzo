import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop, uuid, cash, age } from '../support/TestShop.js';

import { withDemand } from '../../src/modules/stock.js';
import { local, addDays } from '../../src/shared/Clock.js';

let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

test('products: add, change, barcodes, prices and what employees see', async () => {
  const p = await t.call('owner', '/api/products', { name: 'Test stout', categoryId: 1, price: 300, cost: 150, codes: ['5000000001118'], openingStock: 12, caseSize: 6, safety: 4 }); assert.ok(p.id); assert.equal(await t.stock(p.id), 12);
  assert.equal((await t.call('owner', '/api/products', { name: 'Copy', categoryId: 1, price: 1, codes: ['5000000001118'] })).code, 'barcode_used');
  assert.equal((await t.call('owner', '/api/products', { id: p.id, name: 'Test stout', categoryId: 1, price: 200, floor: 250 })).code, 'below_floor');
  assert.equal((await t.call('owner', '/api/products', { id: p.id, name: 'Test stout', categoryId: 1, price: 320, cost: 150, codes: [] })).id, p.id);
  const log = await t.sql(`SELECT detail FROM audit_log WHERE action='price_change' AND entity=$1`, String(p.id)); assert.match(log[0].detail, /"from":300,"to":320/);
  const seen = (await t.call('staff', '/api/products')).list.find(x => x.id === p.id); assert.equal(seen.cost, undefined); assert.equal(seen.price, 320); assert.deepEqual(seen.codes, ['5000000001118']);
  assert.equal((await t.call('manager', '/api/products')).list.find(x => x.id === p.id).cost, 150);
  for (const b of [{ name: '' }, { name: 'x', categoryId: 999, price: 1 }, { name: 'x', categoryId: 1, price: -1 }, { name: 'x', categoryId: 1, price: 1, supplierId: 999 }, { id: 999999, name: 'x', categoryId: 1, price: 1 }, { name: 'x', categoryId: 1, price: 1, codes: 'abc' }, { name: 'x\u0000y', categoryId: 1, price: 1 }]) { const r = await t.call('owner', '/api/products', b); assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(b)); }
  await t.call('owner', '/api/products', { id: p.id, name: 'Test stout', categoryId: 1, price: 320, active: false }); assert.ok(!(await t.call('staff', '/api/products')).list.some(x => x.id === p.id));
});
test('reorder sums: 12 a day, 3 days to arrive, 12 spare means reorder at 48', () => {
  const p = withDemand({ sold: 336, stock: 48, lead_days: 3, safety_stock: 12, case_size: 24, first_at: '2020-01-01' }); assert.deepEqual([p.perDay, p.reorderAt, p.low, p.suggest], [12, 48, true, 96]);
  assert.equal(withDemand({ sold: 0, stock: 0, lead_days: 2, safety_stock: 0, case_size: 1, first_at: null }).low, false);
});
test('running totals always match the full history', async () => {
  const [x] = await t.sql('SELECT COUNT(*)::int n FROM (SELECT product_id, SUM(qty) q FROM stock_movements GROUP BY 1) m JOIN stock_levels l USING (product_id) WHERE m.q<>l.qty'); assert.equal(x.n, 0);
  const [y] = await t.sql(`SELECT COUNT(*)::int n FROM (SELECT product_id,(at AT TIME ZONE 'UTC')::date d,-SUM(qty) q FROM stock_movements WHERE reason IN ('sale','refund','manual_fix') GROUP BY 1,2) m JOIN product_days p ON p.product_id=m.product_id AND p.day=m.d WHERE p.sold<>m.q`); assert.equal(y.n, 0);
});
test('deliveries: cost rises suggest a price, dates are tracked, and bad lines undo everything', async () => {
  const cola = t.item('Cola').id, was = await t.stock(cola), soon = addDays(local('Europe/London').date, 5);
  const w = (await t.call('staff', '/api/stock/receive', { reference: 'INV 1', lines: [{ productId: cola, qty: 24, cost: 101, expiresOn: soon }] })).warnings[0]; assert.ok(w.marginNow < w.marginBefore && w.suggestedPrice > w.price && w.suggestedPrice % 5 === 0); assert.equal(await t.stock(cola), was + 24);
  assert.equal((await t.call('staff', '/api/stock/receive', { lines: [{ productId: cola, qty: 5 }, { productId: 999999, qty: 5 }] })).status, 400); assert.equal(await t.stock(cola), was + 24, 'all or nothing');
  const b = (await t.call('staff', '/api/stock/expiring')).list.find(x => x.expires_on === soon); assert.equal(b.qty, 24); await t.call('staff', '/api/stock/expiring', { id: b.id }); assert.ok(!(await t.call('staff', '/api/stock/expiring')).list.some(x => x.id === b.id));
});
test('counts and write-offs', async () => {
  const id = t.item('Milk').id; assert.equal((await t.call('staff', '/api/stock/adjust', { productId: id, reason: 'count', qty: 33 })).stock, 33); assert.equal((await t.call('staff', '/api/stock/adjust', { productId: id, reason: 'breakage', qty: 2, note: 'Dropped' })).change, -2); assert.equal(await t.stock(id), 31);
  assert.equal((await t.call('staff', '/api/stock/adjust', { productId: id, reason: 'magic', qty: 2 })).status, 400);
});
test('low stock alerts go out once a day, and the morning list once', async () => {
  const ice = t.item('Bag of ice').id; await t.mail(); await t.call('staff', '/api/stock/adjust', { productId: ice, reason: 'count', qty: 1 }); await t.call('staff', '/api/stock/adjust', { productId: ice, reason: 'count', qty: 0 });
  const m = (await t.mail()).filter(x => /Running out: Bag of ice/.test(x.subject)); assert.deepEqual(m.map(x => x.to).sort(), ['manager@demo.test', 'owner@demo.test', 'staff@demo.test']); assert.match(m[0].html, /cid:low@stokzo/);
  const list = await t.call('manager', '/api/stock/order'); assert.ok(Object.values(list).flat().some(x => x.name === 'Bag of ice 2kg' && x.suggest % x.caseSize === 0));
});
test('suppliers', async () => { assert.ok((await t.call('manager', '/api/suppliers', { name: 'New Co', email: 'Orders@New.co', leadDays: 3 })).id); assert.equal((await t.call('manager', '/api/suppliers', { name: 'new co' })).code, 'exists'); assert.equal((await t.call('manager', '/api/suppliers', { name: 'Z', email: 'nope' })).status, 400); });

test('supplier orders: make, send by email, receive in parts, finish and cancel', async () => {
  const cola = t.item('Cola').id, crisps = t.item('Ready').id, sup = (await t.call('manager', '/api/me')).suppliers.find(s => s.name === 'New Co').id, o = await t.call('manager', '/api/orders', { supplierId: sup, lines: [{ productId: cola, qty: 48 }, { productId: crisps, qty: 12 }] });
  assert.equal((await t.call('staff', '/api/orders/receive', { id: o.id, lines: [{ productId: cola, qty: 1 }] })).code, 'closed'); await t.mail();
  assert.equal((await t.call('manager', '/api/orders/send', { id: o.id, email: true })).ok, true); assert.equal((await t.call('manager', '/api/orders/send', { id: o.id })).code, 'sent');
  const m = (await t.mail()).find(x => x.to === 'orders@new.co'); assert.match(m.text, /48 x Cola/); assert.doesNotMatch(m.text + m.html, /£/, 'costs are not sent');
  const was = await t.stock(cola); assert.equal((await t.call('staff', '/api/orders/receive', { id: o.id, lines: [{ productId: cola, qty: 40 }] })).status, 'part'); assert.equal(await t.stock(cola), was + 40);
  assert.equal((await t.call('staff', '/api/orders/receive', { id: o.id, finish: true, lines: [{ productId: crisps, qty: 12 }] })).status, 'received'); assert.equal((await t.call('manager', '/api/orders/cancel', { id: o.id })).code, 'closed');
  const view = (await t.call('manager', '/api/orders')).list.find(x => x.id === o.id); assert.equal(view.lines.find(l => l.productId === cola).received, 40);
  const p = await t.call('manager', '/api/orders', { lines: [{ productId: cola, qty: 1 }] }); assert.equal((await t.call('manager', '/api/orders/cancel', { id: p.id })).ok, true); assert.equal((await t.call('staff', '/api/orders')).status, 403);
});

test('offers across products: cheapest way for the customer, fair VAT, dates and refunds', async () => {
  const a = t.item('Cola'), b = t.item('Tonic'), d = await t.call('manager', '/api/deals', { name: 'Any 3 mixers', qty: 3, price: 450, productIds: [a.id, b.id] }); assert.ok(d.id);
  assert.equal((await t.call('staff', '/api/me')).deals[0].price, 450);
  const lines = [{ productId: a.id, qty: 2 }, { productId: b.id, qty: 2 }], c = await t.call('staff', '/api/sales/check', { lines }); assert.equal(c.total, 450 + 185, 'the dearest three make the deal');
  const s = await t.sell('staff', lines), got = await t.call('staff', `/api/sales/${s.id}`); assert.equal(got.lines.reduce((x, l) => x + l.line_total, 0), 635);
  let back = 0; for (const l of got.lines) back += (await t.call('manager', '/api/refunds', { saleId: s.id, method: 'cash', reason: 'x', restock: true, lines: [{ lineId: l.id, qty: l.qty }] })).total ?? (await t.call('manager', '/api/shift/open', { float: 0 }), (await t.call('manager', '/api/refunds', { saleId: s.id, method: 'cash', reason: 'x', restock: true, lines: [{ lineId: l.id, qty: l.qty }] })).total); assert.equal(back, -635);
  await t.call('manager', '/api/deals', { id: d.id, name: 'Any 3 mixers', qty: 3, price: 450, productIds: [a.id, b.id], endsOn: '2020-01-01' }); assert.equal((await t.call('staff', '/api/sales/check', { lines })).total, 790);
  assert.equal((await t.call('manager', '/api/deals', { name: 'x', qty: 3, price: 1, productIds: [999999] })).status, 400); assert.equal((await t.call('manager', '/api/deals', { name: 'x', qty: 2, price: 1, productIds: [a.id], startsOn: '2026-02-01', endsOn: '2026-01-01' })).status, 400);
});
test('Scotland: alcohol is never cheaper in quantity', async () => {
  const ale = t.item('Pale ale'), lines = [{ productId: ale.id, qty: 4 }]; assert.equal((await t.call('staff', '/api/sales/check', { lines, age })).total, 900);
  await t.sql(`UPDATE shops SET nation='scotland'`); assert.equal((await t.call('staff', '/api/sales/check', { lines, age })).total, 1000); assert.equal((await t.call('staff', '/api/products')).list.find(p => p.id === ale.id).offerQty, null);
  assert.equal((await t.call('manager', '/api/deals', { name: 'x', qty: 2, price: 100, productIds: [ale.id] })).code, 'multibuy'); await t.sql(`UPDATE shops SET nation='england'`);
});

test('price files: check first, then all or nothing', async () => {
  const cola = t.item('Cola').id, rows = [{ code: '5000000000098', name: 'Cola 500ml', cost: 99, price: 1 }, { code: '5000000002221', name: 'New lemonade', cost: 60, price: 150, caseSize: 12 }, { code: '5000000002222', name: 'Wrong digit', price: 1 }, { code: '5000000002221', name: 'Twice', price: 1 }, { code: '5000000002238', name: 'No price' }, { code: '', name: 'x' }];
  const look = await t.call('manager', '/api/products/import', { rows, categoryId: 6 }); assert.deepEqual([look.add, look.change, look.problemCount], [1, 1, 4]); assert.equal((await t.sql('SELECT cost FROM products WHERE id=$1', cola))[0].cost, 101, 'nothing changed yet');
  assert.equal((await t.call('manager', '/api/products/import', { rows, categoryId: 6, apply: true })).saved, true); const [p] = await t.sql('SELECT price,cost FROM products WHERE id=$1', cola); assert.deepEqual([p.price, p.cost], [185, 99], 'shelf prices stay unless asked');
  assert.equal((await t.call('staff', '/api/products/import', { rows, categoryId: 6 })).status, 403); assert.equal((await t.call('manager', '/api/products/import', { rows: [], categoryId: 6 })).status, 400);
});
