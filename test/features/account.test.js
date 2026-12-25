import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop, uuid, cash, age } from '../support/TestShop.js';

import { Totp } from '../../src/shared/Totp.js';

let t;
before(async () => { t = await TestShop.open(); t.site = 'http://localhost:3000'; });
after(() => t.close());

const link = async who => (await t.mail()).filter(m => m.to === who).at(-1).text.match(/#set=([\w-]+)/)[1];

test('owners and employees have separate doors, and permissions are enforced by the server', async () => {
  const go = (email, password, as) => t.call('door', '/api/login', { email: `${email}@demo.test`, password, as });
  assert.equal((await go('staff', 'demo-staff-1', 'owner')).code, 'wrong_door'); assert.equal(t.jar.door, undefined); assert.equal((await go('owner', 'demo-owner-1', 'team')).code, 'wrong_door'); assert.equal((await go('staff', 'wrong', 'owner')).code, 'wrong', 'a wrong password never reveals the role');
  assert.equal((await go('staff', 'demo-staff-1', 'team')).ok, true); assert.equal((await go('MANAGER', 'demo-manager-1', 'team')).ok, true, 'capital letters do not matter');
  const u = (await t.call('owner', '/api/staff')).list.find(x => x.role === 'staff'), saved = await t.call('owner', '/api/staff', { ...u, perms: { sell: false, drawer: false, deliver: false, adjust: false } }); assert.equal(saved.perms.sell, false);
  for (const [p, b] of [['/api/sales', { id: uuid() }], ['/api/card', { id: uuid(), amount: 1 }], ['/api/drawer', { kind: 'no_sale', reason: 'x' }], ['/api/stock/receive', { lines: [] }], ['/api/stock/adjust', {}], ['/api/orders/receive', {}], ['/api/refunds', {}]]) assert.equal((await t.call('staff', p, b)).status, 403, p);
  assert.equal((await t.call('staff', '/api/staff', { ...u })).status, 403, 'employees cannot give themselves permission'); await t.call('owner', '/api/staff', { ...u, perms: {} });
});
test('PIN sign-ins act as an employee, even for the owner', async () => {
  t.jar.pin = t.jar.staff; assert.equal((await t.call('pin', '/api/switch', { userId: t.d.ownerId, pin: '1111' })).ok, true); for (const p of ['/api/dashboard', '/api/my/payslips', '/api/settings', '/api/my/data', '/api/staff']) assert.equal((await t.call('pin', p)).status, 403, p);
  assert.equal((await t.call('pin', '/api/products')).list[0].cost, undefined); assert.equal((await t.call('staff', '/api/me')).status, 401, 'the old session ended'); await t.login('staff');
});
test('inviting somebody: they choose their own password and PIN, once', async () => {
  const p = await t.call('owner', '/api/staff', { name: 'Noor New', email: 'Noor@demo.test', role: 'manager', payRate: 1300 }); assert.equal(p.waiting, true); const [row] = await t.sql('SELECT * FROM users WHERE id=$1', p.id); assert.ok(!JSON.stringify(row).toLowerCase().includes('noor@'), 'the address is never stored readably');
  assert.equal((await t.call('x', '/api/login', { email: 'noor@demo.test', password: '' })).status, 401, 'no password means no way in'); const k = await link('noor@demo.test'), use = b => t.call('x', '/api/use-link', { token: k, ...b });
  for (const w of ['short', 'aaaaaaaaaaaaaa', 'password123456', '123456789012']) assert.equal((await use({ password: w })).code, 'weak', w); assert.equal((await use({ password: 'green kettle window', pin: '1234' })).code, 'weak', 'a manager needs a longer PIN');
});
test('a weak PIN does not use up the invitation, and a used link is dead', async () => {
  const id = (await t.call('owner', '/api/staff')).list.find(x => x.name === 'Noor New').id; assert.equal((await t.call('owner', '/api/staff/invite', { id })).ok, true); const k = await link('noor@demo.test'), use = b => t.call('x', '/api/use-link', { token: k, password: 'green kettle window', ...b });
  assert.equal((await use({ pin: '111111' })).code, 'weak'); assert.equal((await use({ pin: '493817' })).door, 'team'); assert.equal((await use({})).code, 'link'); assert.equal((await t.call('noor', '/api/login', { email: 'noor@demo.test', password: 'green kettle window' })).ok, true); assert.equal((await t.call('owner', '/api/staff/invite', { id })).code, 'done');
});
test('forgotten password: the same answer for everyone, one use, and every device signed out', async () => {
  await t.mail(); assert.deepEqual(await t.call('x', '/api/reset', { email: 'nobody@demo.test' }), await t.call('x', '/api/reset', { email: 'noor@demo.test' })); await new Promise(r => setTimeout(r, 150)); const mail = await t.mail(); assert.equal(mail.length, 1); assert.match(mail[0].html, /localhost:3000\/#set=/);
  const k = mail[0].text.match(/#set=([\w-]+)/)[1]; assert.equal((await t.call('x', '/api/use-link', { token: k, password: 'yellow bicycle river' })).ok, true); assert.equal((await t.call('noor', '/api/me')).status, 401); assert.equal((await t.call('noor', '/api/login', { email: 'noor@demo.test', password: 'yellow bicycle river' })).ok, true);
  await t.call('x', '/api/reset', { email: 'noor@demo.test' }); await new Promise(r => setTimeout(r, 150)); const old = (await t.mail())[0].text.match(/#set=([\w-]+)/)[1]; await t.sql(`UPDATE user_tokens SET expires_at=now()-interval '1 minute'`); assert.equal((await t.call('x', '/api/use-link', { token: old, password: 'purple mountain tea' })).code, 'link');
});
test('changing a password or PIN needs the current password', async () => {
  assert.equal((await t.call('noor', '/api/password', { current: 'wrong', next: 'orange lamp garden' })).status, 403); assert.equal((await t.call('noor', '/api/pin', { current: 'yellow bicycle river', pin: '274918' })).ok, true); assert.equal((await t.call('noor', '/api/password', { current: 'yellow bicycle river', next: 'orange lamp garden' })).ok, true); assert.equal((await t.call('noor', '/api/me')).status, 401);
});
test('two-step sign-in, recovery codes, and turning it off', async () => {
  const go = b => t.call('owner', '/api/two-step', { password: 'demo-owner-1', ...b }), step = Math.floor(Date.now() / 30000); assert.equal((await go({ step: 'confirm', code: '000000' })).code, 'start'); const { secret: key, link: app } = await go({ step: 'start' }); assert.match(app, /^otpauth:/); const { codes } = await go({ step: 'confirm', code: Totp.code(key, step) }); assert.equal(codes.length, 8);
  const login = b => t.call('o2', '/api/login', { email: 'owner@demo.test', password: 'demo-owner-1', ...b }); assert.equal((await login({})).needsCode, true); assert.equal(t.jar.o2, undefined); assert.equal((await login({ code: Totp.code(key, step) })).status, 401, 'a code cannot be used twice');
  const twice = await Promise.all([login({ code: codes[0] }), login({ code: codes[0] })]); assert.equal(twice.filter(r => r.ok).length, 1, 'a recovery code works once, even at the same moment'); assert.ok(!(await t.sql('SELECT totp_secret,recovery FROM users WHERE id=$1', t.d.ownerId)).some(r => (r.totp_secret + r.recovery).includes(key)));
  await t.sql('UPDATE users SET totp_last=0'); assert.equal((await go({ step: 'off', code: Totp.code(key, step) })).ok, true); await t.login('owner');
});
test('devices: see them, end one, end the rest, and get told about a new one', async () => {
  await t.login('staff'); const ua = { 'User-Agent': 'Mozilla/5.0 (iPhone) Safari/604' }; await t.mail(); await t.call('phone', '/api/login', { email: 'staff@demo.test', password: 'demo-staff-1' }, { headers: ua }); assert.match((await t.mail()).find(m => m.to === 'staff@demo.test').text, /Safari on iPhone/);
  const list = (await t.call('staff', '/api/my/devices')).list; assert.equal(list.filter(x => x.here).length, 1); assert.ok(!JSON.stringify(list).includes('token')); assert.equal((await t.call('staff', '/api/my/devices/end', { id: list.find(x => x.device === 'Safari on iPhone').id })).count, 1); assert.equal((await t.call('phone', '/api/me')).status, 401);
  await t.login('manager'); assert.ok((await t.call('owner', '/api/sign-out-everyone', {})).count > 0); assert.equal((await t.call('manager', '/api/me')).status, 401); assert.equal((await t.call('owner', '/api/me')).status, 200); await t.login('manager'); await t.login('staff'); assert.ok((await t.call('owner', '/api/security')).list.some(e => e.event === 'signed_in' && e.ip));
});
test('sessions end when idle, when old, and when somebody leaves', async () => {
  await t.login('staff'); await t.sql(`UPDATE sessions SET seen_at=now()-interval '5 hours' WHERE user_id=$1`, t.d.staff); assert.equal((await t.call('staff', '/api/me')).status, 401); await t.login('staff'); await t.sql(`UPDATE sessions SET expires_at=now() WHERE user_id=$1`, t.d.staff); assert.equal((await t.call('staff', '/api/me')).status, 401);
  await t.login('staff'); const u = (await t.call('owner', '/api/staff')).list.find(x => x.id === t.d.staff); await t.call('owner', '/api/staff', { ...u, active: false }); assert.equal((await t.call('staff', '/api/me')).status, 401); assert.equal((await t.call('staff', '/api/login', { email: 'staff@demo.test', password: 'demo-staff-1' })).status, 401); await t.call('owner', '/api/staff', { ...u, active: true });
  assert.equal((await t.call('owner', '/api/staff', { ...(await t.call('owner', '/api/staff')).list.find(x => x.role === 'owner'), role: 'staff' })).code, 'self'); assert.equal((await t.call('owner', '/api/staff', { ...u, email: 'owner@demo.test' })).code, 'exists');
});
test('guessing is slowed down, even when sent all at once', async () => {
  const all = await Promise.all(Array.from({ length: 25 }, () => t.call('x', '/api/login', { email: 'manager@demo.test', password: 'nope' }))); assert.ok(all.filter(r => r.status === 401).length <= 5); assert.ok(all.some(r => r.status === 429)); assert.equal((await t.call('x', '/api/login', { email: 'manager@demo.test', password: 'demo-manager-1' })).status, 429);
  await t.login('staff').catch(() => {}); const pins = await Promise.all(Array.from({ length: 15 }, (_, i) => t.call('owner', '/api/sales', { id: uuid(), age, lines: [{ manual: true, categoryId: 6, price: 1, qty: 1, reason: 'loose' }], payments: cash(1), approver: { userId: t.d.mgr, pin: String(1000 + i) } }))); assert.ok(pins.filter(r => r.code === 'approval').length <= 5, 'failed sales do not undo the count'); assert.ok(pins.some(r => r.code === 'locked'));
});
