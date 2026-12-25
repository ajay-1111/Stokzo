// How the Node.js server asks the Python advice service, and what happens when it cannot.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { TestShop } from '../support/TestShop.js';
import { useAdvice } from '../../src/modules/advice.js';
import { dailySummary } from '../../src/modules/reports.js';

const KEY = 'k'.repeat(40), DAY = { date: '2026-09-17', expected: 1000, low: 900, high: 1100, from: 4 };
const GOOD = { tips: [{ level: 'act', title: 'Clean the scanner', why: 'It would not read five times.', view: 'setup' }], forecast: { days: [DAY], off: 7 } };
let t, reply = () => [200, GOOD], partner;
before(async () => { t = await TestShop.open({ days: 3 }); partner = await TestShop.partner((...a) => reply(...a)); });
after(async () => { partner.close(); await t.close(); });
/** Point the server at our stand-in service. */
const on = (more = {}) => useAdvice({ key: KEY, url: partner.url, log: e => t.logs.push(e), ...more });

test('advice reaches the dashboard and the morning email, asked with a signature and only shop numbers', async () => {
  on(); const d = await t.call('owner', '/api/dashboard'); assert.equal(d.status, 200); assert.equal(d.adviceOn, true); assert.deepEqual(d.advice, GOOD);
  const q = partner.got.at(-1); assert.equal(q.url, '/advice'); assert.equal(q.headers['x-stokzo-signature'], createHmac('sha256', KEY).update(q.body).digest('hex'));
  assert.deepEqual(Object.keys(JSON.parse(q.body)), ['org', 'shop', 'at']); assert.ok(Math.abs(Date.now() - JSON.parse(q.body).at) < 5000);
  const [shop] = await t.sql('SELECT * FROM shops WHERE id=$1', t.d.shopId); assert.match((await t.in(() => dailySummary(t.db, shop))).body, /Worth knowing\n- Clean the scanner/);
});
test('without a key, advice is off and nothing is called', async () => {
  on({ key: '' }); const n = partner.got.length, d = await t.call('owner', '/api/dashboard'); assert.equal(d.status, 200); assert.equal(d.adviceOn, false); assert.equal(d.advice, null); assert.equal(partner.got.length, n);
});
test('a broken, strange or missing service never stops the shop, and is left to rest', async () => {
  for (const bad of [() => [500, { error: 'failed' }], () => [200, { hello: 1 }], () => [200, 'not json']]) { reply = bad; on(); const d = await t.call('owner', '/api/dashboard'); assert.equal(d.status, 200); assert.equal(d.adviceOn, true); assert.equal(d.advice, null); }
  const n = partner.got.length; await t.call('owner', '/api/dashboard'); assert.equal(partner.got.length, n, 'it is not asked again straight away');
  on({ url: 'http://127.0.0.1:1' }); assert.equal((await t.call('owner', '/api/dashboard')).advice, null); assert.equal(t.logs.at(-1).event === 'advice_unavailable' || t.logs.some(l => l.event === 'advice_unavailable'), true);
  assert.ok(!t.logs.some(l => l.level === 'error')); reply = () => [200, GOOD]; on(); assert.ok((await t.call('owner', '/api/dashboard')).advice);
});
test('employees cannot read advice', async () => { on(); assert.equal((await t.call('staff', '/api/dashboard')).status, 403); });
