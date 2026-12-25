// Changing many things at once, where prices came from, shelf labels, pay summaries, staff emails and the shared product list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop } from '../support/TestShop.js';
import { sendNotices } from '../../src/modules/notices.js';
import { eanBars } from '../../src/modules/labels.js';
import { config } from '../../src/shared/Config.js';
import { local, addDays } from '../../src/shared/Clock.js';
let t;
before(async () => { t = await TestShop.open({ days: 14 }); });
after(() => t.close());
const list = async (who = 'owner') => (await t.call(who, '/api/products')).list, get = async n => (await list()).find(p => p.name.startsWith(n)), change = (items, who = 'owner') => t.call(who, '/api/products/change', { items });

test('many products change together, or not at all', async () => {
  const cola = await get('Cola'), gin = await get('London gin'); assert.equal((await change([{ id: cola.id, price: 195 }], 'staff')).status, 403);
  assert.equal((await change([{ id: cola.id, was: { price: cola.price, stock: cola.stock }, price: 199, stock: 50 }, { id: gin.id, was: { cost: gin.cost }, cost: 1300, name: 'London dry gin 70cl' }])).saved, 2);
  const now = await get('Cola'); assert.deepEqual([now.price, now.stock, (await get('London dry')).cost], [199, 50, 1300]);
  const bad = await change([{ id: cola.id, price: 210 }, { id: gin.id, price: -5 }]); assert.equal(bad.status, 400); assert.match(bad.error, /London dry gin/); assert.equal((await get('Cola')).price, 199, 'nothing was half saved');
  assert.equal((await change([{ id: cola.id, was: { price: 185 }, price: 150 }])).code, 'changed'); assert.equal((await change([{ id: cola.id, was: { stock: 999 }, stock: 1 }])).code, 'changed', 'sold while it was being counted'); assert.equal((await change([])).status, 400); assert.equal((await change([{ id: 999999, price: 1 }])).status, 404); assert.equal((await change([{ id: cola.id, price: 1 }, { id: cola.id, price: 2 }])).status, 400);
  const h = (await t.call('owner', `/api/products/history?id=${cola.id}`)).list; assert.deepEqual([h[0].from, h[0].to], [185, 199]); assert.ok(h[0].name); assert.equal((await t.call('staff', `/api/products/history?id=${cola.id}`)).status, 403);
});
test('shelf labels: only what changed, and a later change asks again', async () => {
  const all = (await list()).filter(p => p.labelDue); assert.ok(all.length); await t.call('owner', '/api/labels/done', { items: all.map(p => ({ id: p.id, price: p.price })) }); assert.equal((await list()).filter(p => p.labelDue).length, 0); assert.equal((await t.call('owner', '/api/labels.pdf')).code, 'empty');
  const cola = await get('Cola'); await change([{ id: cola.id, price: 205 }]); const pdf = await t.call('owner', `/api/labels.pdf?ids=${cola.id}&start=4`, null, { raw: true }), b = Buffer.from(await pdf.arrayBuffer()); assert.equal(b.subarray(0, 5).toString(), '%PDF-'); assert.equal((await t.call('owner', `/api/labels.pdf?ids=${cola.id}&start=999`)).status, 400); assert.equal((await t.call('staff', '/api/labels.pdf')).status, 403);
  await change([{ id: cola.id, price: 209 }]); await t.call('owner', '/api/labels/done', { items: [{ id: cola.id, price: 205 }] }); assert.equal((await get('Cola')).labelDue, true, 'the printed label is already old'); assert.ok(eanBars('5000000000098'));
});
test('suppliers and your own categories can be corrected; the standard ones cannot', async () => {
  const s = (await t.call('owner', '/api/suppliers')).list[0]; assert.equal((await t.call('owner', '/api/suppliers', { id: s.id, name: 'Better name', email: 'a@b.test', leadDays: 4 })).id, s.id); assert.equal((await t.call('owner', '/api/suppliers')).list.find(x => x.id === s.id).leadDays, 4);
  const { id } = await t.call('owner', '/api/categories', { name: 'Kegs', vatRate: 20, rule: 'alcohol' }); assert.equal((await t.call('owner', '/api/categories', { id, name: 'Beer kegs', vatRate: 20, rule: 'alcohol' })).id, id); const me = await t.call('owner', '/api/me'); assert.ok(me.categories.find(c => c.name === 'Beer kegs').own); assert.equal((await t.call('owner', '/api/categories', { id: me.categories.find(c => !c.own).id, name: 'X', vatRate: 0, rule: 'none' })).code, 'standard');
});
test('a pay summary shows pay before tax, and never calls itself a payslip', async () => {
  const today = local('Europe/London').date, p = await t.call('owner', '/api/payslips/draft', { userId: t.d.staff, from: addDays(today, -14), to: today, payDate: today }); assert.ok(p.before_tax);
  assert.equal((await t.call('owner', '/api/payslips/edit', { id: p.id, gross: p.gross, tax: 100, ni: 0, pension: 0, other: 0 })).code, 'before_tax'); assert.equal((await t.call('owner', '/api/payslips/issue', { id: p.id })).status, 'issued'); const m = (await t.mail()).find(x => x.to === 'staff@demo.test' && /pay summary/i.test(x.subject)); assert.ok(m); assert.doesNotMatch(m.text, /£/);
  const csv = await (await t.call('owner', `/api/payroll.csv?from=${addDays(today, -1)}&to=${today}`, null, { raw: true })).text(); assert.match(csv, new RegExp((p.gross / 100).toString().replace('.', '\\.'))); assert.equal((await t.call('manager', `/api/payroll.csv?from=${today}&to=${today}`)).status, 403);
});
test('staff are told about their shifts and hours: one email for a batch, and only if the owner wants it', async () => {
  const at = h => new Date(Date.now() + h * 36e5).toISOString(), plan = (a, b) => t.call('owner', '/api/rota', { userId: t.d.staff, startsAt: at(a), endsAt: at(b) }), send = q => t.in(async () => sendNotices(t.db, await t.db.get('SELECT * FROM shops WHERE id=?', t.d.shopId), q)); await t.mail();
  await plan(30, 34); await plan(54, 58); assert.equal(await send(5), 0, 'waits in case more changes come'); assert.equal(await send(0), 1); const m = (await t.mail()).filter(x => /shifts/i.test(x.subject)); assert.equal(m.length, 1); assert.equal(m[0].to, 'staff@demo.test');
  await t.call('owner', '/api/settings', { key: 'notices', value: { shifts: false, hours: true, leave: true } }); await plan(78, 82); assert.equal(await send(0), 0);
});
test('the shared list gives a name only when enough businesses agree, and never who or how much', async () => {
  const code = '5000159484695', need = config.stock.sharedNamesNeeded, look = () => t.call('owner', '/api/products/lookup', { code }); assert.equal((await t.call('owner', '/api/settings/integration', { kind: 'catalogue', provider: 'stokzo', values: {}, password: 'demo-owner-1' })).ok, true); assert.equal((await look()).found, null);
  for (let i = 0; i < need; i++) { const [o] = await t.sql(`INSERT INTO orgs (name) VALUES ('Other ${i}') RETURNING id`); await t.sql('INSERT INTO shared_names (org_id,code,name) VALUES ($1,$2,$3)', o.id, code.padStart(14, '0'), 'Twix twin 50g'); const f = (await look()).found; if (i < need - 1) assert.equal(f, null); else assert.deepEqual(Object.keys(f).filter(k => f[k] != null), ['name']); }
  assert.ok((await t.sql('SELECT COUNT(*)::int n FROM shared_names WHERE org_id=$1', t.d.orgId))[0].n > 0); await t.call('owner', '/api/settings/integration', { kind: 'catalogue', provider: 'none', values: {}, password: 'demo-owner-1' }); assert.equal((await t.sql('SELECT COUNT(*)::int n FROM shared_names WHERE org_id=$1', t.d.orgId))[0].n, 0, 'leaving takes your names away');
});
