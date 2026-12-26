import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
process.env.STOKZO__integrations__allowPrivateHosts = 'true'; // so tests can stand in for other companies on this computer
const { TestShop, uuid, cash, age } = await import('../support/TestShop.js');
const { settings } = await import('../../src/modules/settings.js');
const { kickBytes } = await import('../../src/modules/hardware.js');

let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

const SECRET = 'a-long-shared-secret';
const choose = (kind, provider, values = {}, password = 'demo-owner-1') => t.call('owner', '/api/settings/integration', { kind, provider, values, password });
const signed = (g, text) => createHmac('sha256', SECRET).update(`${g.headers['x-stokzo-time']}.${text}`).digest('hex') === g.headers['x-stokzo-signature'];

test('settings are checked, and only owners change them', async () => {
  const set = (who, key, value) => t.call(who, '/api/settings', { key, value }), p = { mode: 'network', address: '192.168.1.60', port: 9100, name: '', width: 32, pound: 'cp437', cut: false };
  assert.equal((await set('manager', 'printer', p)).status, 403); assert.equal((await set('owner', 'printer', { ...p, address: '8.8.8.8' })).status, 400); assert.equal((await set('owner', 'printer', { ...p, mode: 'windows', name: 'x & del' })).status, 400);
  for (const k of ['constructor', '__proto__', 'payments', 'toString']) assert.equal((await set('owner', k, {})).status, 400, k);
  assert.equal((await set('owner', 'printer', p)).ok, true); assert.equal((await set('owner', 'drawer', { openOnCard: true, pin: 1, pulse: 100 })).ok, true);
  assert.deepEqual([...kickBytes((await t.in(() => settings(t.db, t.d.shopId))).drawer)], [0x1b, 0x70, 1, 50, 0xfa]);
  assert.equal((await set('owner', 'receipt', { print: 'ask', header: 'Hi', footer: 'Bye' })).ok, true); assert.equal((await set('owner', 'stock', { coverDays: 0, alertHour: 8 })).status, 400); assert.equal((await set('owner', 'daily', { summary: false })).ok, true);
  assert.equal((await set('owner', 'shop', { name: 'New name', vatNumber: 'GB1', alcoholFrom: '25:00', alcoholTo: '23:00' })).status, 400); assert.equal((await set('owner', 'shop', { name: 'New name', vatNumber: 'GB1', alcoholFrom: '00:00', alcoholTo: '00:00', nation: 'wales' })).ok, true); assert.equal((await t.call('staff', '/api/me')).shop.name, 'New name');
});
test('categories belong to one shop', async () => { assert.ok((await t.call('owner', '/api/categories', { name: 'Kegs', vatRate: 20, rule: 'alcohol' })).id); assert.equal((await t.call('owner', '/api/categories', { name: 'kegs', vatRate: 20, rule: 'none' })).code, 'exists'); assert.equal((await t.call('owner', '/api/categories', { name: 'Q', vatRate: 7, rule: 'none' })).status, 400); assert.equal((await t.call('owner', '/api/categories', { name: 'Q', vatRate: 5, rule: 'magic' })).status, 400); });
test('the set-up screen describes every plug-in and never shows a secret', async () => {
  const s = await t.call('owner', '/api/settings'); assert.deepEqual(s.integrations.map(i => i.kind), ['payments', 'catalogue', 'events', 'accounts', 'alerts', 'shelf', 'idcheck', 'deliveroo', 'justeat', 'uber']); assert.deepEqual(s.integrations[0].plugins.map(p => p.name), ['separate', 'simulator', 'dojo', 'revolut', 'square', 'sumup', 'stripe', 'gateway']);
  assert.equal((await choose('payments', 'nope')).status, 400); assert.equal((await choose('nope', 'none')).status, 400); assert.equal((await choose('payments', 'separate', {}, 'wrong')).status, 403); assert.equal((await choose('payments', 'gateway', { url: 'ftp://x', secret: SECRET })).status, 400);
});
test('any other payment company through a signed bridge: take, repeat, decline, unclear and refund', async () => {
  const paid = {}, bridge = await TestShop.partner((q, b) => { if (q.url === '/health') return [200, { ok: true }]; const d = b && JSON.parse(b); if (q.url === '/payments') { paid[d.id] ??= { status: d.amount === 113 ? 'declined' : d.amount === 117 ? 'thinking' : 'approved', ref: 'r-' + d.id }; return [200, paid[d.id]]; } if (q.url === '/refunds') return [200, { status: 'approved', ref: 'back-1' }]; if (q.url.endsWith('/cancel')) return [500, {}]; return [200, paid[q.url.split('/')[2]] ?? {}]; });
  const plug = (await import('../../src/integrations/payments.js')).payments.get('gateway'); plug.fields[0].pattern = '^http'; // this computer has no https
  assert.equal((await choose('payments', 'gateway', { url: bridge.url, secret: SECRET, live: true })).ok, true); assert.ok(signed(bridge.got[0], 'GET./health.'));
  const view = await t.call('owner', '/api/settings'); assert.ok(!JSON.stringify(view).includes(SECRET)); assert.equal(view.integrations[0].plugins.find(x => x.name === 'gateway').fields[1].saved, true); assert.ok(!(await t.sql('SELECT value FROM secrets')).some(r => r.value.includes(SECRET)));
  const id = uuid(); assert.equal((await t.call('staff', '/api/card', { id, amount: 185 })).status, 'approved'); const g = bridge.got.find(x => x.url === '/payments'); assert.ok(signed(g, `POST./payments.${g.body}`));
  assert.equal((await t.call('staff', '/api/card', { id: uuid(), amount: 113 })).status, 'declined'); const odd = uuid(); assert.equal((await t.call('staff', '/api/card', { id: odd, amount: 117 })).status, 'unknown', 'an answer we do not know is never treated as declined'); assert.equal((await t.call('staff', `/api/card/${odd}/cancel`, {})).status, 'unknown');
  await t.call('manager', '/api/shift/open', { float: 0 }); const s = uuid(); assert.equal((await t.call('manager', '/api/sales', { id: s, lines: [{ productId: t.item('Cola').id, qty: 1 }], payments: [{ method: 'card', amount: 185, attemptId: id }] })).total, 185);
  const line = (await t.call('manager', `/api/sales/${s}`)).lines[0]; assert.equal((await t.call('manager', '/api/refunds', { id: uuid(), saleId: s, method: 'card', reason: 'x', lines: [{ lineId: line.id, qty: 1 }] })).total, -185);
  await bridge.close(); assert.equal((await t.call('staff', '/api/card', { id: uuid(), amount: 185 })).status, 'unknown', 'no answer is never called declined'); await choose('payments', 'separate'); assert.equal((await t.sql('SELECT COUNT(*)::int n FROM secrets'))[0].n, 0);
});
test('events reach another system signed, once, and are tried again when it is down', async () => {
  let up = false; const other = await TestShop.partner(() => [up ? 200 : 503, {}]), plug = (await import('../../src/integrations/events.js')).events.get('webhook'); plug.fields[0].pattern = '^http';
  assert.equal((await choose('events', 'webhook', { url: other.url, secret: SECRET, 'sale.made': true, 'stock.changed': false })).ok, true); await t.sell('manager', [{ productId: t.item('Cola').id, qty: 1 }]); await t.mail(); assert.equal(other.got.length, 1);
  up = true; await t.sql(`UPDATE outbox SET next_at=now() WHERE channel='event'`); await t.mail(); assert.equal(other.got.length, 2); const e = JSON.parse(other.got[1].body); assert.equal(e.event, 'sale.made'); assert.equal(e.data.total, 185); assert.ok(signed(other.got[1], other.got[1].body)); assert.doesNotMatch(other.got[1].body, /Marcus|manager/, 'no person is named');
  await t.sql(`UPDATE outbox SET next_at=now()`); await t.mail(); assert.equal(other.got.length, 2); assert.equal((await t.call('owner', '/api/settings/integration/test', { kind: 'events' })).ok, true); await other.close(); assert.equal((await t.call('owner', '/api/settings/integration/test', { kind: 'events' })).code, 'test_failed'); await choose('events', 'none');
});
test('barcode lookup in any product database', async () => {
  const shop = await TestShop.partner(q => (q.url === '/p/5000000003334' && q.headers['x-key'] === 'k-123' ? [200, { data: { items: [{ title: 'Fancy tonic', pence: 199 }] } }] : [404, {}])), plug = (await import('../../src/integrations/catalogue.js')).catalogue.get('http'); plug.fields[0].pattern = '^http';
  assert.equal((await choose('catalogue', 'http', { url: `${shop.url}/p/{code}`, header: 'X-Key', key: 'k-123', namePath: 'data.items.0.title', pricePath: 'data.items.0.pence' })).ok, true);
  assert.deepEqual((await t.call('staff', '/api/products/lookup', { code: '5000000003334' })).found, { name: 'Fancy tonic', price: 199 }); assert.equal((await t.call('staff', '/api/products/lookup', { code: '5000000009999' })).found, null); assert.equal((await t.call('staff', '/api/products/lookup', { code: '5000000000098' })).productId, t.item('Cola').id); await shop.close(); assert.equal((await t.call('staff', '/api/products/lookup', { code: '5000000003334' })).code, 'lookup');
});
test('keys for other systems: only what was allowed, only this shop, and off when revoked', async () => {
  const { key } = await t.call('owner', '/api/keys', { name: 'Stock system', scopes: ['products:read', 'stock:write'], password: 'demo-owner-1' }), api = async (path, body, k = key) => { const r = await fetch(t.base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const list = await api('/api/v1/products'), cola = list.products.find(p => p.codes.includes('5000000000098')); assert.ok(cola.cost); assert.equal((await api('/api/v1/sales?from=2026-01-01&to=2026-12-31')).status, 403);
  assert.deepEqual((await api('/api/v1/stock/deliveries', { reference: 'EDI', lines: [{ code: '5000000000098', qty: 6 }] })).warnings, []); assert.equal((await api('/api/v1/stock/counts', { lines: [{ productId: cola.id, qty: 77 }] })).counts[0].stock, 77); assert.equal((await api('/api/v1/stock/counts', { lines: [{ code: '1', qty: 7 }] })).status, 400);
  assert.equal((await api('/api/v1/products', null, 'stk_' + 'x'.repeat(43))).status, 401); assert.equal((await api('/api/me')).status, 401, 'a key is not a sign-in'); assert.ok(!(await t.sql('SELECT key_hash FROM api_keys'))[0].key_hash.includes(key));
  const reader = (await t.call('owner', '/api/keys', { name: 'Accounts', scopes: ['sales:read'], password: 'demo-owner-1' })).key, y = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10), s = await api(`/api/v1/sales?from=${y}&to=${y}`, null, reader); assert.ok(s.sales.length > 5 && s.sales[0].lines[0].name); assert.doesNotMatch(JSON.stringify(s), /user|Ella|Marcus/);
  const id = (await t.call('owner', '/api/settings')).keys[0].id; await t.call('owner', '/api/keys/revoke', { id }); assert.equal((await api('/api/v1/products')).status, 401); assert.equal((await t.call('owner', '/api/keys', { name: 'x', scopes: ['everything'], password: 'demo-owner-1' })).status, 400);
});
test('the print helper: test page, results, a new token', async () => {
  assert.ok((await t.call('owner', '/api/settings/test', { what: 'page' })).job); const h = k => ({ Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }), jobs = (await (await fetch(t.base + '/api/print-jobs', { headers: h(t.d.agent) })).json()).jobs, j = jobs.at(-1); assert.ok(j);
  await fetch(t.base + '/api/print-jobs', { method: 'POST', headers: h(t.d.agent), body: JSON.stringify({ id: j.id, ok: false, error: 'Out of paper' }) }); assert.deepEqual((({ status, error }) => ({ error }))(await t.call('staff', `/api/print/${j.id}`)), { error: 'Out of paper' });
  const s = await t.call('owner', '/api/settings'); assert.equal(s.agent.online, true); assert.equal(s.lastJob.error, 'Out of paper');
  const next = (await t.call('owner', '/api/settings/agent', { password: 'demo-owner-1' })).token; assert.equal((await fetch(t.base + '/api/print-jobs', { headers: h(t.d.agent) })).status, 401); assert.equal((await fetch(t.base + '/api/print-jobs', { headers: h(next) })).status, 200);
});
