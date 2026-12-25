import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
process.env.STOKZO__app__signup = 'true'; process.env.STOKZO__security__ownersNeedTwoStep = 'true';
const { TestShop } = await import('../support/TestShop.js'), { Migrator } = await import('../../src/shared/Migrator.js'), { Totp } = await import('../../src/shared/Totp.js');

let t, ran = 0;
before(async () => { t = await TestShop.open({ days: 1, app: { jobsToken: 'jobs-token', runJobs: async () => { ran++; } } }); t.site = 'http://localhost:3000'; });
after(() => t.close());
const link = m => m.text.match(/#set=([\w-]+)/)[1];

test('a new business signs itself up, and starts empty and separate', async () => {
  const b = { shop: 'Hill Wines', name: 'Sam Hill', email: 'sam@hill.test', nation: 'scotland', agree: true }, go = x => t.call('new', '/api/signup', { ...b, ...x }); for (const x of [{ agree: false }, { agree: 'yes' }, { email: 'x' }, { shop: '' }, { nation: 'narnia' }]) assert.equal((await go(x)).status, 400, JSON.stringify(x));
});
test('sign-up says the same for a known address, and only a new one gets a business', async () => {
  await t.sql('DELETE FROM throttles'); await t.mail(); const b = { shop: 'Hill Wines', name: 'Sam Hill', email: 'sam@hill.test', nation: 'scotland', agree: true }; assert.deepEqual(await t.call('new', '/api/signup', b), await t.call('new', '/api/signup', { ...b, email: 'owner@demo.test' })); const m = await t.mail(); assert.deepEqual(m.map(x => x.to), ['sam@hill.test']); assert.equal((await t.sql('SELECT COUNT(*)::int n FROM orgs'))[0].n, 2);
  await t.call('new', '/api/use-link', { token: link(m[0]), password: 'heather glen otter', pin: '582914' }); assert.equal((await t.call('new', '/api/login', { email: 'sam@hill.test', password: 'heather glen otter', as: 'owner' })).ok, true);
  assert.equal((await t.call('new', '/api/products')).code, 'two_step', 'this server makes owners turn on two-step sign-in first'); assert.equal((await t.call('new', '/api/me')).user.needsTwoStep, true); const { secret } = await t.call('new', '/api/two-step', { step: 'start', password: 'heather glen otter' }); await t.call('new', '/api/two-step', { step: 'confirm', password: 'heather glen otter', code: Totp.code(secret, Math.floor(Date.now() / 30000)) });
  assert.equal((await t.call('new', '/api/products')).list.length, 0); assert.equal((await t.call('new', '/api/me')).shop.nation, 'scotland'); assert.equal((await t.sql(`SELECT COUNT(*)::int n FROM audit_log WHERE action='business_created'`))[0].n, 2, 'the demo shop and this one');
});
test('a scheduler can start the waiting work, with its own token', async () => { const go = k => fetch(`${t.base}/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${k}` } }); assert.equal((await go('jobs-token')).status, 200); assert.equal((await go('metrics-token')).status, 404); assert.equal(ran, 1); });
test('the database can be built by a cloud administrator who is not a superuser', async () => {
  const name = `${t.name}_c`, role = `adm_${process.pid}`, app = `app_${process.pid}`; await t.root.query(`CREATE ROLE ${role} LOGIN CREATEROLE PASSWORD 'pw'`); await t.root.query(`CREATE DATABASE ${name} OWNER ${role}`); const u = new URL(t.adminUrl); u.username = role; u.password = 'pw'; u.pathname = name;
  try { await Migrator.migrate(u.href, { app, appPassword: 'pw' }); u.username = app; const c = new pg.Client({ connectionString: u.href }); await c.connect(); assert.equal((await c.query('SELECT COUNT(*)::int n FROM sales')).rows[0].n, 0); await assert.rejects(c.query('DELETE FROM sales'), /permission denied/); await c.end(); } finally { await t.root.query(`DROP DATABASE ${name} WITH (FORCE)`); await t.root.query(`DROP ROLE ${app}`); await t.root.query(`DROP ROLE ${role}`); }
});
