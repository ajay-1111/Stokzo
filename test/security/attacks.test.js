import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';
process.env.STOKZO__server__maxRequestsPerMinute = '4000'; // high enough for the attacks below; the last test goes past it
const { TestShop, uuid, cash } = await import('../support/TestShop.js'), { routes, RANK } = await import('../../src/server/routes.js');

let t, all;
before(async () => { t = await TestShop.open({ days: 5 }); all = routes({ live: {}, cookies: {} }); });
after(() => t.close());

/** An example address for a route written as a pattern. */
const example = p => (typeof p === 'string' ? p : p.source.replace(/^\^|\$$/g, '').replaceAll('\\/', '/').replaceAll('\\.', '.').replace('([0-9a-f-]{36})', uuid()).replace(/\(\\d\{1,\d+\}\)/, '1'));
/** Send exactly these bytes and return what comes back. */
const raw = bytes => new Promise(ok => { const s = connect(new URL(t.base).port, '127.0.0.1', () => s.write(bytes)); let out = ''; s.on('data', d => { out += d; }); s.on('close', () => ok(out)); s.on('error', () => ok(out)); setTimeout(() => s.destroy(), 1500); });

test('every address needs a sign-in, and every role stops where it should', async () => {
  assert.ok(all.length > 80); for (const [m, p, who] of all) { const path = example(p), r = await t.call('nobody', path, m === 'POST' ? {} : undefined); assert.equal(r.status, 401, path); }
  t.jar.pin = t.jar.staff; assert.equal((await t.call('pin', '/api/switch', { userId: t.d.ownerId, pin: '1111' })).ok, true); await t.login('staff');
  for (const [m, p, who] of all) { const path = example(p), need = who === 'staff+' ? 1 : who === 'reports' ? 3 : RANK[who], body = m === 'POST' ? {} : undefined; if (path === '/api/logout') continue; if (need > 1) assert.equal((await t.call('staff', path, body)).status, 403, `employee ${path}`); if (need > 2) assert.equal((await t.call('manager', path, body)).status, 403, `manager ${path}`); if (t.jar.pin && (need > 1 || who === 'staff+')) assert.equal((await t.call('pin', path, body)).status, 403, `PIN ${path}`); }
});
test('nonsense sent to every address never causes a fault', async () => {
  const junk = [{}, { id: { a: 1 }, lines: 'x', userId: [] }, { id: '1; DROP TABLE sales', productId: '1 OR 1=1', lines: [{ productId: '1' }], key: '__proto__', value: null }, { id: -1, lines: [null], from: 5, to: {}, approver: 'x', payments: {}, perms: 'x', kind: 'constructor', password: ['x'] }, { id: 1e999, userId: 2 ** 40, name: '\u0000', startsAt: 'x', endsAt: 9e99 }];
  for (const [m, p] of all) { const path = example(p); if (['/api/logout', '/api/events'].includes(path)) continue; for (const j of m === 'POST' ? junk : [undefined]) { const r = await t.call('owner', path + (m === 'GET' && !path.includes('.pdf') ? `?from=x'&to=--&group=%00&id=${encodeURIComponent("' OR 1=1")}` : ''), j, { raw: true }); if (r.status === 401) { await t.login('owner'); continue; } assert.ok(r.status < 500, `${m} ${path} ${JSON.stringify(j)} gave ${r.status}`); await r.arrayBuffer(); } }
  assert.ok(!t.logs.some(l => l.level === 'error'), JSON.stringify(t.logs.find(l => l.level === 'error'))); await t.login('owner');
});
test('nothing typed by a person becomes part of a database command', async () => {
  for (const x of ["'; DROP TABLE users; --", '" OR ""="', '\\', '%', '$1', '${1}', '?']) { const p = await t.call('owner', '/api/products', { name: x, categoryId: 1, price: 100 }); assert.ok(p.id, x); assert.equal((await t.call('owner', '/api/products')).list.find(y => y.id === p.id).name, x); assert.equal((await t.call('x', '/api/login', { email: x, password: x })).status, 401); }
  for (const f of ['Database', 'Guard', 'AuditTrail']) assert.doesNotMatch(readFileSync(new URL(`../../src/shared/${f}.js`, import.meta.url), 'utf8'), /\$\{b\./); assert.ok((await t.sql('SELECT COUNT(*)::int n FROM users'))[0].n >= 3);
});
test('another website cannot use a signed-in browser', async () => {
  const go = headers => t.call('owner', '/api/drawer', { kind: 'no_sale', reason: 'x' }, { headers }); for (const h of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) assert.equal((await go(h)).code, 'origin', JSON.stringify(h)); assert.notEqual((await go({ Origin: t.base })).code, 'origin');
  assert.equal((await t.call('owner', '/api/drawer', { kind: 'no_sale' }, { headers: { 'Content-Type': 'text/plain' } })).status, 415); const r = await fetch(`${t.base}/api/me`, { headers: { Cookie: t.jar.owner, Origin: 'https://evil.example' } }); assert.equal(r.headers.get('access-control-allow-origin'), null); await r.arrayBuffer();
});
test('cookies and headers', async () => {
  const r = await t.call('x', '/api/login', { email: 'staff@demo.test', password: 'demo-staff-1' }, { raw: true }), c = r.headers.get('set-cookie'); assert.match(c, /HttpOnly; SameSite=Strict; Path=\//); const h = (await fetch(t.base + '/')).headers; assert.match(h.get('content-security-policy'), /default-src 'none'/); assert.doesNotMatch(h.get('content-security-policy'), /script-src[^;]*unsafe/); assert.equal(h.get('x-frame-options'), 'DENY'); assert.equal(h.get('x-content-type-options'), 'nosniff'); assert.equal(h.get('x-powered-by'), null); assert.equal((await fetch(t.base + '/api/me')).headers.get('cache-control'), 'no-store');
  assert.ok(!(await t.sql('SELECT token_hash FROM sessions')).some(s => c.includes(s.token_hash)), 'a stolen database holds no usable sessions');
  const safe = await TestShop.open({ days: 1, app: { appUrl: 'https://shop.example' } }); const s = await safe.call('y', '/api/login', { email: 'staff@demo.test', password: 'demo-staff-1' }, { raw: true }); assert.match(s.headers.get('set-cookie'), /^__Host-sid=.*; Secure/); assert.match(s.headers.get('strict-transport-security'), /max-age=63072000/); await s.arrayBuffer(); await safe.close();
});
test('session tokens: forged, altered and empty ones do nothing', async () => { for (const v of ['sid=', 'sid=x', `sid=${'a'.repeat(43)}`, `sid=${'a'.repeat(9000)}`, 'sid=__proto__', t.jar.owner.slice(0, -1) + (t.jar.owner.endsWith('A') ? 'B' : 'A')]) assert.equal((await fetch(`${t.base}/api/me`, { headers: { Cookie: v } })).status, 401, v.slice(0, 40)); });
test('files outside the public folder cannot be read', async () => { for (const p of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/etc/passwd', '/....//package.json', '/.env', '/config/default.json', '/src/main.js', '/email/../../package.json', '/%00', '/%', '/\\..\\package.json']) { const r = await raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`); assert.match(r, /^HTTP\/1.1 (4\d\d)/, `${p}: ${r.slice(0, 80)}`); assert.doesNotMatch(r, /"dependencies"|root:/); } });
test('huge, slow, broken and mixed-up requests', async () => {
  assert.equal((await t.call('owner', '/api/products', { name: 'x'.repeat(2_100_000) })).status, 413); assert.equal((await fetch(`${t.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' })).status, 400); for (const b of ['[]', '"x"', 'null', '5']) assert.equal((await fetch(`${t.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b })).status, 400, b);
  assert.equal((await fetch(`${t.base}/api/login`, { method: 'DELETE' })).status, 405); assert.match(await raw('POST /api/login HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /api/me HTTP/1.1\r\n\r\n'), /^HTTP\/1.1 400/, 'smuggling'); assert.match(await raw(`GET / HTTP/1.1\r\nHost: x\r\nX: ${'a'.repeat(20000)}\r\n\r\n`), /431/); assert.match(await raw('GARBAGE\r\n\r\n'), /400/);
  const deep = '{"a":'.repeat(50000) + '1' + '}'.repeat(50000); assert.ok((await fetch(`${t.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: deep })).status < 500); const p = await fetch(`${t.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"__proto__":{"role":"owner"},"constructor":{"prototype":{"x":1}}}' }); assert.ok(p.status < 500); assert.equal({}.role, undefined);
});
test('money cannot be bent: prices, amounts and quantities come from the server', async () => {
  await t.login('staff'); const id = t.item('Cola').id, sell = b => t.call('staff', '/api/sales', { id: uuid(), lines: [{ productId: id, qty: 1 }], payments: cash(185), ...b }); await t.call('staff', '/api/shift/open', { float: 0 });
  for (const b of [{ lines: [{ productId: id, qty: 1, price: 1 }], payments: cash(1) }, { lines: [{ productId: id, qty: -1 }], payments: cash(-185) }, { lines: [{ productId: id, qty: 0.5 }], payments: cash(92) }, { lines: [{ productId: id, qty: 1e9 }] }, { payments: cash(184) }, { payments: [] }, { payments: [{ method: 'card', amount: 185, attemptId: uuid() }] }, { payments: [{ method: 'free', amount: 185 }] }, { payments: [...cash(200), ...cash(-15)] }, { lines: [] }, { total: 0, payments: cash(0) }]) { const r = await sell(b); assert.ok([400, 402, 403, 404, 409, 422].includes(r.status) && r.code !== 'signed_out', JSON.stringify([b, r])); } const good = await sell({}); assert.equal(good.total, 185, JSON.stringify(good));
});
test('faults say nothing about how the app works, and are fully logged', async () => {
  await t.sql('ALTER TABLE suppliers RENAME TO suppliers_x'); const r = await t.call('owner', '/api/me'); await t.sql('ALTER TABLE suppliers_x RENAME TO suppliers'); assert.equal(r.status, 500); assert.doesNotMatch(r.error, /supplier|relation|SELECT|\.js/); const id = r.error.match(/quote ([\w-]+)/)[1], line = t.logs.find(l => l.id === id); assert.match(line.reason, /suppliers/); assert.equal(line.user, t.d.ownerId);
});
test('blocked attempts are written in the security log', async () => { await t.call('staff', '/api/settings'); await new Promise(r => setTimeout(r, 100)); assert.ok((await t.call('owner', '/api/security')).list.some(e => e.event === 'blocked' && /settings/.test(e.detail))); });
test('health and measurements', async () => { assert.equal((await fetch(t.base + '/healthz')).status, 200); assert.equal((await fetch(t.base + '/ready')).status, 200); assert.equal((await fetch(t.base + '/readyz')).status, 200); assert.equal((await fetch(t.base + '/metrics')).status, 404); const m = await (await fetch(t.base + '/metrics', { headers: { Authorization: 'Bearer metrics-token' } })).text(); assert.match(m, /requests/); for (const h of [{}, { Authorization: 'Bearer ' }, { Authorization: 'Bearer wrong' }]) assert.equal((await fetch(t.base + '/tasks', { method: 'POST', headers: h })).status, 404); });
test('one address cannot flood the server', async () => { const a = []; for (let i = 0; i < 45 && !a.includes(429); i++) a.push(...await Promise.all(Array.from({ length: 200 }, () => fetch(t.base + '/api/public').then(async r => { await r.arrayBuffer(); return r.status; })))); assert.ok(a.includes(429)); assert.ok(!a.some(s => s >= 500)); });
