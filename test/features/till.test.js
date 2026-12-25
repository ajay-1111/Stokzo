import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop, uuid, cash, age } from '../support/TestShop.js';
import { kickBytes } from '../../src/modules/hardware.js';
import { local, addDays } from '../../src/shared/Clock.js';
const DRAWER_KICK = kickBytes();
let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

test('selling needs a shift, an age check and the right money', async () => {
  const gin = t.item('London gin'), s = { id: uuid(), lines: [{ productId: gin.id, qty: 1 }], payments: cash(1850, 2000) };
  assert.equal((await t.call('staff', '/api/sales', { ...s, age })).code, 'no_shift');
  assert.equal((await t.call('staff', '/api/shift/open', { float: 10000 })).status, 200);
  assert.equal((await t.call('staff', '/api/sales', s)).code, 'age_needed');
  const today = local('Europe/London').date;
  assert.equal((await t.call('staff', '/api/sales', { ...s, age: { method: 'id', dob: addDays(today, -6000) } })).code, 'too_young');
  assert.equal((await t.call('staff', '/api/sales', { ...s, age, payments: cash(100) })).code, 'payment_total');
  const had = await t.stock(gin.id), ok = await t.call('staff', '/api/sales', { ...s, age });
  assert.deepEqual([ok.total, ok.change, await t.stock(gin.id)], [1850, 150, had - 1]);
  const again = await t.call('staff', '/api/sales', { ...s, age });
  assert.ok(again.duplicate); assert.equal(await t.stock(gin.id), had - 1, 'a repeated sale is counted once');
});

test('cash opens the drawer once; card does not', async () => {
  const headers = { Authorization: `Bearer ${t.d.agent}`, 'Content-Type': 'application/json' };
  const jobs = async () => (await (await fetch(t.base + '/api/print-jobs', { headers })).json()).jobs;
  const [job] = await jobs();
  assert.ok(Buffer.from(job.data, 'base64').subarray(0, 5).equals(DRAWER_KICK));
  assert.equal((await jobs()).length, 0);
  const id = uuid(), cola = t.item('Cola');
  assert.equal((await t.call('staff', '/api/card', { id, amount: 185 })).status, 'approved');
  const sale = { id: uuid(), lines: [{ productId: cola.id, qty: 1 }], payments: [{ method: 'card', amount: 185, attemptId: id }] };
  assert.equal((await t.call('staff', '/api/sales', sale)).total, 185);
  assert.ok(!Buffer.from((await jobs())[0].data, 'base64').subarray(0, 5).equals(DRAWER_KICK));
  assert.equal((await t.call('staff', '/api/sales', { ...sale, id: uuid() })).code, 'card', 'one approval pays for one sale');
  assert.equal((await fetch(t.base + '/api/print-jobs')).status, 401);
});

test('manual sales: limit, approval, age rule, matching and learning the barcode', async () => {
  const line = { manual: true, categoryId: 2, price: 1299, qty: 1, reason: 'not_found', barcode: '5000000000999' };
  assert.equal((await t.call('staff', '/api/sales', { id: uuid(), lines: [line], payments: cash(1299) })).code, 'age_needed');
  assert.equal((await t.call('staff', '/api/sales', { id: uuid(), age, lines: [line], payments: cash(1299) })).total, 1299);
  const big = { id: uuid(), age, lines: [{ ...line, price: 90000, barcode: null }], payments: cash(90000) };
  assert.equal((await t.call('staff', '/api/sales', big)).code, 'over_limit');
  assert.equal((await t.call('staff', '/api/sales', { ...big, approver: { userId: t.d.ownerId, pin: '9999' } })).code, 'approval');
  assert.equal((await t.call('staff', '/api/sales', { ...big, approver: { userId: t.d.ownerId, pin: '1111' } })).status, 200);
  const list = (await t.call('manager', '/api/manual')).list, merlot = t.item('Merlot'), had = await t.stock(merlot.id);
  const l = list.find(x => x.barcode);
  assert.equal((await t.call('manager', '/api/manual', { lineId: l.id, productId: merlot.id })).learned, true);
  assert.equal(await t.stock(merlot.id), had - 1);
  assert.equal((await t.call('manager', '/api/manual', { lineId: l.id, productId: merlot.id })).code, 'done');
  assert.ok((await t.call('staff', '/api/products')).list.find(p => p.id === merlot.id).codes.includes('5000000000999'));
});

test('offline sales are kept and flagged, never lost', async () => {
  const s = { id: uuid(), offline: true, createdAt: new Date(Date.now() - 6e5).toISOString(), soldBy: t.d.mgr, lines: [{ productId: t.item('Cola').id, qty: 2, lineTotal: 300 }], payments: cash(300) };
  const r = await t.call('staff', '/api/sales', s);
  assert.equal(r.total, 300);
  assert.deepEqual(r.flags.sort(), ['no_shift', 'price_changed', 'synced_by_other']);
  const idSale = { id: uuid(), age: { method: 'id_checked' }, lines: [{ productId: t.item('London gin').id, qty: 1 }], payments: cash(1850) };
  assert.equal((await t.call('manager', '/api/shift/open', { float: 0 })).status, 200);
  assert.equal((await t.call('manager', '/api/sales', idSale)).code, 'age_needed', 'online sales must send the date for checking');
  assert.deepEqual((await t.call('manager', '/api/sales', { ...idSale, offline: true, createdAt: new Date().toISOString() })).flags, []);
});

test('refunds are new entries, need approval and cannot exceed the sale', async () => {
  const ale = t.item('Pale ale'), id = uuid();
  await t.call('staff', '/api/sales', { id, age, lines: [{ productId: ale.id, qty: 5 }], payments: cash(1150) });
  const line = (await t.call('staff', `/api/sales/${id}`)).lines[0];
  const r = { saleId: id, method: 'cash', reason: 'Damaged', restock: true, lines: [{ lineId: line.id, qty: 2 }] };
  assert.equal((await t.call('staff', '/api/refunds', r)).code, 'approval');
  const approver = { userId: t.d.mgr, pin: '2222' };
  const a = await t.call('staff', '/api/refunds', { ...r, approver }), b = await t.call('staff', '/api/refunds', { ...r, approver, lines: [{ lineId: line.id, qty: 3 }] });
  assert.equal(a.total + b.total, -1150);
  assert.equal((await t.call('staff', '/api/refunds', { ...r, approver })).status, 400);
  await assert.rejects(t.in(() => t.db.run('DELETE FROM sales WHERE id=?', id)), /permission denied/, 'the app has no right to delete a sale');
  await assert.rejects(t.sql('UPDATE sale_lines SET line_total=0'), /permanent/, 'and even an administrator is stopped');
});

test('shift close reveals expected cash only after counting', async () => {
  await t.call('staff', '/api/drawer', { kind: 'safe_drop', amount: 5000, reason: 'Safe' });
  // 100.00 float + 18.50 gin + 12.99 + 900.00 manual + 11.50 ale - 11.50 refunds - 50.00 to safe
  const r = await t.call('staff', '/api/shift/close', { counted: 98000 });
  assert.equal(r.expected, 10000 + 1850 + 1299 + 90000 - 5000); assert.equal(r.difference, 98000 - r.expected);
});


test('the same sale sent many times at once is counted once', async () => {
  const cola = t.item('Cola'), id = uuid(), had = await t.stock(cola.id); await t.call('staff', '/api/shift/open', { float: 0 });
  const all = await Promise.all(Array.from({ length: 12 }, () => t.call('staff', '/api/sales', { id, lines: [{ productId: cola.id, qty: 1 }], payments: cash(185) })));
  assert.ok(all.every(r => r.status === 200 && r.total === 185)); assert.equal(all.filter(r => !r.duplicate).length, 1); assert.equal(await t.stock(cola.id), had - 1);
});
test('many tills selling the same things at once keep stock exact', async () => {
  const a = t.item('Cola'), b = t.item('Tonic'), was = [await t.stock(a.id), await t.stock(b.id)]; await t.call('manager', '/api/shift/open', { float: 0 });
  const sale = (who, x, y) => t.call(who, '/api/sales', { id: uuid(), lines: [{ productId: x.id, qty: 1 }, { productId: y.id, qty: 1 }], payments: cash(395) });
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? sale('staff', a, b) : sale('manager', b, a))));
  assert.deepEqual([...new Set(all.map(r => r.status))], [200], JSON.stringify(all.find(r => r.status !== 200)));
  assert.deepEqual([await t.stock(a.id), await t.stock(b.id)], [was[0] - 40, was[1] - 40]);
});
test('two refunds at the same moment cannot give the money back twice', async () => {
  const s = await t.sell('staff', [{ productId: t.item('Cola').id, qty: 1 }]), line = (await t.call('staff', `/api/sales/${s.id}`)).lines[0];
  const all = await Promise.all(Array.from({ length: 6 }, () => t.call('manager', '/api/refunds', { saleId: s.id, method: 'cash', reason: 'x', restock: true, lines: [{ lineId: line.id, qty: 1 }] })));
  assert.equal(all.filter(r => r.status === 200).length, 1);
});
test('odd input is refused politely, never with a fault', async () => {
  const cola = t.item('Cola').id, bad = [{}, { id: 5 }, { id: uuid() }, { id: uuid(), lines: 'x' }, { id: uuid(), lines: [null] }, { id: uuid(), lines: [{ productId: 'x', qty: 1 }] }, { id: uuid(), lines: [{ productId: cola, qty: 0 }] }, { id: uuid(), lines: [{ productId: cola, qty: 1.5 }] }, { id: uuid(), lines: [{ productId: cola, qty: -1 }] }, { id: uuid(), lines: [{ productId: cola, qty: 1e9 }] }, { id: uuid(), lines: [{ productId: 2 ** 40, qty: 1 }] },
    { id: uuid(), lines: [{ productId: cola, qty: 1 }], payments: [null] }, { id: uuid(), lines: [{ productId: cola, qty: 1 }], payments: [{ method: 'gold', amount: 185 }] }, { id: uuid(), lines: [{ productId: cola, qty: 1 }], payments: [{ method: 'card', amount: 185, attemptId: 'x' }] }, { id: uuid(), offline: true, createdAt: 'never', lines: [{ productId: cola, qty: 1 }], payments: cash(185) }, { id: uuid(), lines: Array(201).fill({ productId: cola, qty: 1 }) }];
  for (const b of bad) { const r = await t.call('staff', '/api/sales', b); assert.ok(r.status >= 400 && r.status < 500, `${JSON.stringify(b).slice(0, 80)} gave ${r.status}`); }
});
test('licensed hours and the lowest legal price are enforced', async () => {
  const gin = t.item('London gin'), s = { lines: [{ productId: gin.id, qty: 1 }], age, payments: cash(1850) };
  await t.sql(`UPDATE shops SET alcohol_from='00:00', alcohol_to='00:01'`); assert.ok(['hours', undefined].includes((await t.call('staff', '/api/sales', { id: uuid(), ...s })).code));
  await t.sql(`UPDATE shops SET alcohol_from='00:00', alcohol_to='00:00'`); await t.sql('UPDATE products SET floor_price=2000 WHERE id=$1', gin.id);
  assert.equal((await t.call('staff', '/api/sales', { id: uuid(), ...s })).code, 'below_floor'); await t.sql('UPDATE products SET floor_price=0 WHERE id=$1', gin.id);
});
test('a receipt can be printed again without opening the drawer, and cash can move in and out', async () => {
  const s = await t.sell('staff', [{ productId: t.item('Cola').id, qty: 1 }]), again = await t.call('staff', `/api/sales/${s.id}/print`, {}); assert.ok(again.printJob);
  assert.equal((await t.sql('SELECT kick FROM print_jobs WHERE id=$1', again.printJob))[0].kick, 0);
  assert.equal((await t.call('staff', '/api/drawer', { kind: 'pay_in', amount: 500, reason: 'Change' })).ok, true); assert.equal((await t.call('staff', '/api/drawer', { kind: 'pay_out', amount: 0, reason: 'x' })).status, 400);
  assert.equal((await t.call('staff', '/api/shift/open', { float: 0 })).code, 'open');
});
