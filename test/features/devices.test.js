// Finding and connecting devices, and printing on a till's own printer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { TestShop } from '../support/TestShop.js';
import { neighbours, networkPrinters, installedPrinters, usbPorts } from '../../src/modules/find-printers.js';
import { payments } from '../../src/integrations/payments.js';
let t;
before(async () => { t = await TestShop.open({ days: 1 }); });
after(() => t.close());
const till = { mode: 'till', address: '', port: 9100, name: '', width: 42, pound: 'cp858', cut: true };

test('anyone can see what works with Stokzo, and nothing is called linked unless it is', async () => {
  const d = await t.call('nobody', '/api/devices'); assert.equal(d.status, 200); for (const k of ['tills', 'scanners', 'printers', 'cards']) assert.ok(d[k].length > 2, k);
  for (const c of d.cards) if (c.use) { assert.ok(payments.has(c.use)); assert.ok(c.steps.length > 1); } assert.ok(d.cards.some(c => !c.use)); assert.ok(!d['//']);
});
test('the owner asks, the helper looks, and only sensible printers come back', async () => {
  const { token } = await t.call('owner', '/api/settings/agent', { password: 'demo-owner-1' }), as = { headers: { Authorization: `Bearer ${token}` } };
  assert.equal((await t.call('manager', '/api/settings/agent/find', {})).status, 403); assert.equal((await t.call('x', '/api/print-jobs', null, as)).find, false);
  await t.call('owner', '/api/settings/agent/find', {}); assert.equal((await t.call('x', '/api/print-jobs', null, as)).find, true); assert.equal((await t.call('owner', '/api/settings')).agent.looking, true);
  await t.call('x', '/api/print-jobs', { found: [{ mode: 'network', address: '192.168.1.77', label: 'Kitchen<b>' }, { mode: 'network', address: '8.8.8.8' }, { mode: 'windows', name: 'x & del' }, { mode: 'shell', name: 'x' }, null] }, as);
  const { agent } = await t.call('owner', '/api/settings'); assert.equal(agent.looking, false); assert.deepEqual(agent.found.map(p => p.address), ['192.168.1.77']); assert.equal((await t.call('x', '/api/print-jobs', null, as)).find, false);
  assert.equal((await t.call('x', '/api/print-jobs', { found: [] }, { headers: { Authorization: 'Bearer nope' } })).status, 401);
});
test('a till with its own printer takes each job once, so a drawer never opens twice', async () => {
  assert.equal((await t.call('owner', '/api/settings', { key: 'printer', value: till })).ok, true); assert.equal((await t.call('staff', '/api/me')).shop.printsHere, true);
  const sale = await t.sell('staff', [{ productId: t.item('Cola').id, qty: 1 }]); assert.ok(sale.printJob);
  const both = await Promise.all([1, 2].map(() => t.call('staff', `/api/print/${sale.printJob}/take`, {}))); assert.deepEqual(both.map(r => r.status).sort(), [200, 404]);
  const bytes = Buffer.from(both.find(r => r.data).data, 'base64'); assert.ok(bytes.includes(Buffer.from([0x1b, 0x70])), 'the drawer signal is in it'); assert.match(bytes.toString('latin1'), /Cola/);
  await t.call('staff', `/api/print/${sale.printJob}/done`, { ok: false, error: 'No paper' }); const j = await t.call('staff', `/api/print/${sale.printJob}`); assert.deepEqual([j.status, j.error], ['failed', 'No paper']);
  assert.equal((await t.call('nobody', `/api/print/${sale.printJob}/take`, {})).status, 401);
  await t.call('owner', '/api/settings', { key: 'printer', value: { ...till, mode: 'network', address: '192.168.1.50' } }); const other = await t.sell('staff', [{ productId: t.item('Cola').id, qty: 1 }]); assert.equal((await t.call('staff', `/api/print/${other.printJob}/take`, {})).code, 'not_here');
});
test('the finder reads the shop network, and one way failing never stops it', async () => {
  const s = net.createServer(c => c.end()); await new Promise(r => s.listen(0, '127.0.0.1', r)); const { port } = s.address();
  assert.deepEqual((await networkPrinters(['127.0.0.1'], port)).map(p => p.address), ['127.0.0.1']); await new Promise(r => s.close(r)); assert.deepEqual(await networkPrinters(['127.0.0.1'], port), []);
  const near = neighbours({ a: [{ family: 'IPv4', address: '192.168.1.9' }], b: [{ family: 'IPv4', address: '8.8.8.8' }], c: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }); assert.equal(near.length, 253); assert.ok(near.every(a => a.startsWith('192.168.1.')) && !near.includes('192.168.1.9'), 'only the shop’s own network');
  await assert.rejects(usbPorts('/nowhere')); await installedPrinters('linux').catch(() => {});
});
