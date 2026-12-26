// Bottle and can deposits, tested as if the start date has passed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.STOKZO__deposit__from = '2020-01-01'; // before anything reads the settings
const { TestShop, uuid, age } = await import('../support/TestShop.js'), { config } = await import('../../src/shared/Config.js'), { depositFor } = await import('../../shared/rules.js');
let t, today, cola; before(async () => { t = await TestShop.open({ days: 1 }); await t.call('staff', '/api/shift/open', { float: 10000 }); cola = t.item('Cola'); today = (await t.sql(`SELECT (now() AT TIME ZONE 'Europe/London')::date::text d`))[0].d; }); after(() => t.close());
const O = (p, b) => t.call('owner', p, b), set = (key, value) => O('/api/settings', { key, value });
/** Sell for cash, whatever is due. */
const sell = async body => { const b = { lines: [], age, ...body }, c = await t.call('staff', '/api/sales/check', b); return t.call('staff', '/api/sales', { id: uuid(), ...b, payments: [{ method: 'cash', amount: c.due, tendered: Math.max(0, c.due) }] }); };

test('bottle deposits: nothing before the date, then 20p a container, never a sale', async () => {
  const R = config.deposit; assert.equal(depositFor(R, { container: 'plastic', containers: 4 }, '2020-01-01'), 4); assert.equal(depositFor(R, { container: 'plastic' }, '2019-12-31'), 0); assert.equal(depositFor(R, { container: 'glass' }, '2028-01-01'), 0); await t.sql(`UPDATE products SET container='plastic' WHERE id=$1`, cola.id); const c = async b => t.call('staff', '/api/sales/check', { lines: [{ productId: cola.id, qty: 2 }], age, ...b });  const x = await c(); assert.equal(x.total, 370); assert.equal(x.due, 410); assert.equal((await c({ extras: [{ kind: 'returns', count: 5 }] })).code, 'off'); await set('deposit', { returns: true, fee: 150 }); const s = await sell({ lines: [{ productId: cola.id, qty: 2 }] }); assert.equal(s.paid, 410); assert.equal(s.vat, 62); const r = await sell({ extras: [{ kind: 'returns', count: 5 }] }); assert.equal(r.paid, -100); const d = await O(`/api/deposits?from=${today}&to=${today}`); assert.deepEqual([d.taken, d.back, d.containers], [40, 100, 5]);
});
