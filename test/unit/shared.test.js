import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { Config, config } from '../../src/shared/Config.js';
import { Validator as V } from '../../src/shared/Validator.js';
import { Vault } from '../../src/shared/Vault.js';
import { Totp } from '../../src/shared/Totp.js';
import { Clock } from '../../src/shared/Clock.js';
import { Csv } from '../../src/shared/Csv.js';
import { Money } from '../../src/shared/Money.js';
import { Logger } from '../../src/shared/Logger.js';
import { Registry } from '../../src/shared/Registry.js';
import { SafeHttp } from '../../src/shared/SafeHttp.js';

const cost = { N: 1024, r: 8, p: 1 };

test('Config: three layers, each overriding the last, and typing mistakes refused', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'stokzo-')), 'c.json'); writeFileSync(file, '{"stock":{"coverDays":9,"leadDays":4}}'); const c = Config.load({ CONFIG_FILE: file, STOKZO__stock__coverDays: '11', STOKZO__app__title: 'My Shop', STOKZO__security__limits__custom: '{"max":1,"minutes":1}' });
  assert.deepEqual([c.stock.coverDays, c.stock.leadDays, c.stock.expiryDays, c.app.title, c.security.limits.custom.max], [11, 4, 14, 'My Shop', 1]);
  for (const bad of [{ STOKZO__stock__coverDay: '1' }, { STOKZO__stock__coverDays: 'ten' }, { STOKZO__tax__vatRates: '20' }, { STOKZO__stock: '5' }]) assert.throws(() => Config.load({ CONFIG_FILE: '/none', ...bad }), /setting/i, JSON.stringify(bad)); assert.throws(() => { c.stock.coverDays = 1; }, /read only|assign/);
});
test('Validator: accepts the good, refuses the odd', () => {
  const no = f => assert.throws(f, e => e.status === 400); assert.equal(V.int(5, 'n'), 5); for (const x of [1.5, '5', NaN, Infinity, -1, null, 1e12, [5], {}]) no(() => V.int(x, 'n')); for (const x of ['1', -1, 0, 2 ** 31, null, {}]) assert.equal(V.id(x), 0);
  assert.equal(V.text('  a ', 't'), 'a'); for (const x of ['', ' ', 5, 'a\u0000', 'x'.repeat(201), null, ['a']]) no(() => V.text(x, 't')); assert.equal(V.text('', 't', { optional: true }), null);
  assert.equal(V.emailAddress('A@B.co'), 'a@b.co'); for (const x of ['a', 'a@b', 'a b@c.co', '<a@b.co>', 'a@b.co,c@d.co', 'a@b.co\nBcc:x@y.zz', "a'@b.co"]) no(() => V.emailAddress(x)); for (const x of ['2026-02-30', '2026-1-1', '1800-01-01', 5, null]) no(() => V.date(x)); for (const x of ['x', '', null, '1500-01-01']) if (x !== null) no(() => V.moment(x));
  assert.equal(V.flag('true'), false); assert.equal(V.flag(1), false); no(() => V.oneOf('__proto__', 'x', ['a'])); no(() => V.list([1], 'x')); no(() => V.list([], 'x')); no(() => V.list(Array(501).fill({}), 'x')); no(() => V.uuid('x')); assert.equal(V.uuid('0B8F0D3E-1111-4222-8333-444455556666'), '0b8f0d3e-1111-4222-8333-444455556666');
});
test('Vault: encryption is tied to its place, changes are noticed, and keys can be replaced', async () => {
  const k1 = randomBytes(32), k2 = randomBytes(32), old = new Vault([k1], { cost }), now = new Vault([k2, k1], { cost }), s = old.lock('a secret £', 'here'); assert.equal(old.unlock(s, 'here'), 'a secret £'); assert.notEqual(old.lock('a', 'x'), old.lock('a', 'x')); assert.throws(() => old.unlock(s, 'there')); assert.throws(() => old.unlock(s.slice(0, -2) + 'AA', 'here')); assert.throws(() => new Vault([k2], { cost }).unlock(s, 'here'));
  assert.equal(now.unlock(s, 'here'), 'a secret £'); assert.ok(now.lock('x', 'y').startsWith(now.keyId)); assert.ok(now.fingerprints('A@b.co ').includes(old.fingerprint('a@b.co'))); const p = await old.hash('my password'); assert.equal(await now.check('my password', p), true); assert.equal(await now.check('My password', p), false); assert.equal(now.outdated(p), true); assert.equal(now.outdated(await now.hash('x')), false); assert.ok(now.macOk([1, 2], old.mac([1, 2]))); assert.ok(!now.macOk([1, 3], old.mac([1, 2])));
  for (const x of [undefined, null, '', {}, ['my password'], 5, 'x'.repeat(5000)]) assert.equal(await old.check(x, p), false); assert.equal(await new Vault([k2], { cost }).hash('x').then(h => old.check('x', h).catch(() => 'no')), 'no', 'a stolen password table is useless without the key');
  for (const e of [{}, { SECRET_KEY: 'short' }]) assert.throws(() => Vault.loadKeys(e), /SECRET_KEY/); assert.ok(config.security.hashing.password.N >= 2 ** 17, 'the OWASP minimum');
});
test('Totp: the standard’s own examples, clock drift and no second use', () => { const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; assert.equal(Totp.code(s, Math.floor(59 / 30)), '287082'); assert.equal(Totp.code(s, Math.floor(1111111109 / 30)), '081804'); const at = 1111111109e3, step = Totp.check(s, '081804', 0, at); assert.ok(step); assert.equal(Totp.check(s, '081804', step, at), null); assert.ok(Totp.check(s, '081804', 0, at + 25e3)); assert.equal(Totp.check(s, '081804', 0, at + 95e3), null); assert.equal(Totp.check(s, 'abcdef', 0, at), null); assert.match(Totp.secret(), /^[A-Z2-7]{32}$/); });
test('Clock: the shop’s own day, summer time and other countries', () => { assert.deepEqual(Clock.local('Europe/London', '2026-06-30T23:30:00Z'), { date: '2026-07-01', time: '00:30', hour: 0 }); assert.equal(Clock.local('Asia/Kolkata', '2026-12-24T19:00:00Z').date, '2026-12-25'); assert.equal(Clock.addDays('2026-03-28', 2), '2026-03-30'); assert.equal(Clock.daysBetween('2026-12-01', '2026-12-31'), 31); assert.equal(Clock.niceDay('2026-12-25'), 'Friday 25 December'); });
test('Csv and Money', () => { for (const x of ['=1+1', '+1', '-1', '@x', '\tx']) assert.ok(Csv.cell(x).startsWith(`"'`), x); assert.equal(Csv.cell(-5), '"-5"'); assert.equal(Csv.cell('a"b'), '"a""b"'); assert.ok(Csv.write([['a']]).startsWith('\ufeff')); assert.equal(Money.show(-1234), '-£12.34'); assert.equal(Money.show(5), '£0.05'); });
test('Logger: private values never reach a log, and one entry is one line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stokzo-')), l = new Logger({ dir, quiet: true }); writeFileSync(join(dir, 'app-2020-01-01.log'), 'old'); writeFileSync(join(dir, 'keep.txt'), 'x'); const loop = {}; loop.a = loop; l.write({ event: 'x', password: 'p1', nested: { token: 't1', apiKey: 'k1', cookie: 'c1', deeper: ['me@home.co', 'postgres://u:pw@h/db', 'Bearer abc.def', 'sk_live_abc123', '4111 1111 1111 1111', 'https://x/#set=abcDEF'] }, reason: 'line1\n{"event":"fake"}' }); l.write({ event: 'loop', loop }); await l.flush();
  const f = join(dir, `app-${new Date().toISOString().slice(0, 10)}.log`), s = readFileSync(f, 'utf8'); assert.doesNotMatch(s, /p1|t1|k1|c1|me@home|u:pw|abc\.def|sk_live|4111|abcDEF/); assert.equal(s.trim().split('\n').length, 2); assert.equal(statSync(f).mode & 0o077, 0, 'only we can read it'); assert.ok(!existsSync(join(dir, 'app-2020-01-01.log')) && readdirSync(dir).includes('keep.txt'));
});
test('Registry: plug-ins are checked when the server starts', () => { const r = new Registry('thing', ['go']).register({ name: 'a', title: 'A', go() {}, fields: [{ name: 'url', label: 'Address', pattern: '^https:' }, { name: 'k', label: 'Key', secret: true }, { name: 'on', label: 'On', type: 'checkbox' }] }); assert.throws(() => r.register({ name: 'b' }), /no go/); assert.throws(() => r.register({ name: 'a', go() {} }), /twice/); assert.deepEqual(r.check('a', { url: 'https://x', k: 's', on: 'yes', extra: 1 }), { plain: { url: 'https://x', on: false }, secret: { k: 's' } }); assert.deepEqual(r.check('a', { url: 'https://x', k: '' }).secret, {}); assert.throws(() => r.check('a', { url: 'http://x' })); assert.throws(() => r.get('zzz')); assert.ok(!JSON.stringify(r.describe()).includes('go')); });
test('SafeHttp: a shop’s settings cannot be used to reach inside our network', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'nonsense']) assert.equal(SafeHttp.isPrivate(ip), true, ip); for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(SafeHttp.isPrivate(ip), false, ip);
  for (const u of ['http://example.com', 'https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'https://u:p@example.com', 'file:///etc/passwd', 'x']) assert.ok(SafeHttp.problem(u), u); assert.equal(SafeHttp.problem('https://example.com/a'), null);
  const s = createServer((q, r) => r.end('inside')); await new Promise(r => s.listen(0, '127.0.0.1', r)); await assert.rejects(SafeHttp.request(`https://localhost:${s.address().port}/`), /public internet/); s.close();
});
