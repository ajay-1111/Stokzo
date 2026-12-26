import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { TestShop } from '../support/TestShop.js';
import { Vault } from '../../src/shared/Vault.js';
import { Database } from '../../src/shared/Database.js';
import { verifyRecords } from '../../src/modules/records.js';
import { Migrator } from '../../src/shared/Migrator.js';

let t, dir;
before(async () => { t = await TestShop.open({ days: 3 }); dir = mkdtempSync(join(tmpdir(), 'stokzo-')); });
after(() => t.close());
const b64 = k => k.toString('base64');
/** Run a command the way an administrator would, and return how it went. */
const run = (args, env = {}) => new Promise(ok => { const p = spawn(process.execPath, args, { env: { ...process.env, NODE_TEST_CONTEXT: undefined, DATABASE_ADMIN_URL: t.adminUrl, DATABASE_URL: t.url, SECRET_KEY: b64(t.key), BACKUP_DIR: dir, ...env } }); let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', code => ok({ code, out })); });
/** A database with nothing in it. */
const empty = async name => { await t.root.query(`CREATE DATABASE ${name}`); return new URL(t.adminUrl).href.replace(t.name, name); };

test('backup and restore: encrypted, checked, tidied, and the copy proves itself', async () => {
  await t.call('staff', '/api/log', { kind: 'refusal', detail: 'Green scarf' }); const old = join(dir, 'stokzo-2020-01-01T00-00-00-000Z.dump.enc'), other = join(dir, 'holiday.jpg'); writeFileSync(old, 'x'); writeFileSync(other, 'x'); utimesSync(old, 1, 1); utimesSync(other, 1, 1);
  const r = await run(['scripts/backup.js']); assert.equal(r.code, 0, r.out); const f = readdirSync(dir).filter(x => x.endsWith('.enc')); assert.equal(f.length, 1, 'the old one was deleted'); assert.ok(readdirSync(dir).includes('holiday.jpg'), 'and nothing else'); const file = join(dir, f[0]); assert.equal(statSync(file).mode & 0o077, 0); assert.doesNotMatch(readFileSync(file, 'latin1'), /PGDMP|CREATE TABLE|Marcus/); assert.ok((await t.call('owner', '/api/safety')).list.find(x => /backup/.test(x.text)).ok);
  const name = `${t.name}_r`, url = await empty(name); try {
    assert.match((await run(['scripts/restore.js', file], { DATABASE_ADMIN_URL: url, SECRET_KEY: b64(randomBytes(32)) })).out, /different key/); const bad = readFileSync(file); bad[5000] ^= 1; const broken = join(dir, 'broken.enc'); writeFileSync(broken, bad); assert.match((await run(['scripts/restore.js', broken], { DATABASE_ADMIN_URL: url })).out, /damaged/);
    const ok = await run(['scripts/restore.js', file], { DATABASE_ADMIN_URL: url }); assert.equal(ok.code, 0, ok.out); assert.match((await run(['scripts/restore.js', file], { DATABASE_ADMIN_URL: url })).out, /not empty/);
    const app = new URL(url); app.username = 'stokzo_app'; app.password = process.env.TEST_APP_PASSWORD ?? ''; const db = new Database(app.href, { vault: t.vault }); const v = await db.as({ org: t.d.orgId, shop: t.d.shopId }, () => verifyRecords(db)); assert.deepEqual(v.problems, []); assert.ok(v.sales > 50); assert.equal((await db.get('SELECT COUNT(*) n FROM sales')).n, 0, 'shops are still separated'); await db.close();
  } finally { await t.root.query(`DROP DATABASE ${name} WITH (FORCE)`); }
});
test('a new master key: everything is encrypted again and everybody can still sign in', async () => {
  const next = randomBytes(32), kay = await t.call('owner', '/api/customers', { name: 'Kay Turner', phone: '07700900555', agreed: true }), env = { SECRET_KEY: b64(next), SECRET_KEY_OLD: b64(t.key) }; await t.call('owner', '/api/privacy/requests', { kind: 'access', detail: 'My data please', person: 'Sam' }); await t.call('owner', '/api/settings', { key: 'tabs', value: { on: true, most: 5000 } }); await t.call('owner', '/api/tabs', { name: 'Tom Baker', phone: '07700900556', most: 1000 }); await t.call('owner', '/api/staff-records', { userId: t.d.staff, kind: 'training', name: 'Age checks', doneOn: new Date().toISOString().slice(0, 10), note: 'Passed' }); const asked = await t.call('visitor', '/api/contact', { name: 'Lee Long', email: 'lee@post.test', message: 'Before the key changed' }); assert.equal((await run(['scripts/rotate-key.js'], { SECRET_KEY: b64(randomBytes(32)), SECRET_KEY_OLD: b64(randomBytes(32)) })).code, 1, 'the wrong old key changes nothing');
  const r = await run(['scripts/rotate-key.js'], env); assert.equal(r.code, 0, r.out); const only = new Vault([next]); for (const u of await t.sql('SELECT id,email_enc,email_hash FROM users')) { const mail = only.unlock(u.email_enc, 'email'); assert.equal(only.fingerprint(mail), u.email_hash); } assert.equal(only.unlock((await t.sql('SELECT detail_enc FROM privacy_requests'))[0].detail_enc, 'privacy'), 'My data please'); assert.equal(only.unlock((await t.sql('SELECT name_enc FROM tabs'))[0].name_enc, 'tab'), 'Tom Baker'); assert.equal(only.unlock((await t.sql('SELECT note_enc FROM staff_records'))[0].note_enc, 'staff'), 'Passed'); const [tk] = await t.sql('SELECT * FROM tickets'), [tl] = await t.sql('SELECT * FROM ticket_lines'); assert.equal(only.unlock(tk.token_enc, 'ticket'), asked.token); assert.equal(only.fingerprint('lee@post.test'), tk.email_hash); assert.equal(only.unlock(tl.name_enc, 'ticket'), 'Lee Long'); const [k] = await t.sql('SELECT * FROM customers WHERE id=$1', kay.id); assert.equal(only.unlock(k.name_enc, 'customer'), 'Kay Turner'); assert.notEqual(k.phone_hash, null); assert.match((await run(['scripts/rotate-key.js'], env)).out, /Done. 0/, 'running it twice is harmless');
  const both = new Database(t.url, { vault: new Vault([next, t.key]) }); assert.deepEqual((await both.as({ org: t.d.orgId, shop: t.d.shopId }, () => verifyRecords(both))).problems, []); await both.close();
  const p = await run(['scripts/reset-password.js', '--email', 'owner@demo.test'], env); assert.equal(p.code, 0, p.out); t.password = p.out.match(/password: (\S+)/)[1]; t.env = env; assert.equal((await run(['scripts/reset-password.js', '--email', 'no@demo.test'], env)).code, 1); assert.equal((await t.call('owner', '/api/me')).status, 401);
});
test('the real server: starts, answers, signs in, writes clean logs and stops tidily', async () => {
  const s = createServer(); await new Promise(r => s.listen(0, r)); const port = s.address().port; await new Promise(r => s.close(r)); const logs = mkdtempSync(join(tmpdir(), 'stokzo-')), p = spawn(process.execPath, ['src/main.js'], { env: { ...process.env, ...t.env, NODE_TEST_CONTEXT: undefined, DATABASE_ADMIN_URL: t.adminUrl, DATABASE_URL: t.url, PORT: port, LOG_DIR: logs, WORKERS: '2' } }); let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/readyz`)).ok) break; } catch { await new Promise(r => setTimeout(r, 150)); } } const at = (path, o) => fetch(`http://127.0.0.1:${port}${path}`, o); assert.equal((await at('/')).status, 200, out);
    const r = await at('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@demo.test', password: t.password, as: 'owner' }) }); assert.equal(r.status, 200, out); const Cookie = r.headers.get('set-cookie').split(';')[0]; for (let i = 0; i < 6; i++) assert.equal((await at('/api/dashboard', { headers: { Cookie } })).status, 200, 'any worker answers');
    assert.equal((await at('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'manager@demo.test', password: 'demo-manager-1' }) })).status, 200, 'an old password still opens after the key changed');
  } finally { const gone = new Promise(r => p.on('close', r)); p.kill('SIGTERM'); assert.equal(await gone, 0, out); }
  const text = readdirSync(logs).map(f => readFileSync(join(logs, f), 'utf8')).join(''); assert.match(text, /"event":"stopped"/); assert.doesNotMatch(text, new RegExp(`${t.password}|owner@demo|postgres://`)); assert.doesNotMatch(text, /"level":"error"/);
});
test('the server refuses to start unsafely', async () => { assert.match((await run(['src/main.js'], { DATABASE_URL: t.adminUrl })).out, /administrator/); assert.match((await run(['src/main.js'], { SECRET_KEY: '' })).out, /SECRET_KEY/); assert.match((await run(['src/main.js'], { STOKZO__stock__typo: '1' })).out, /Unknown setting/); });
test('migrations: safe to repeat, safe together, and never rewritten', async () => { await Promise.all([Migrator.migrate(t.adminUrl), Migrator.migrate(t.adminUrl)]); await t.sql(`UPDATE migrations SET sum='x'`); await assert.rejects(Migrator.migrate(t.adminUrl), /changed after it ran/); await assert.rejects(Migrator.migrate(t.adminUrl, { app: 'x; DROP' }), /not valid/); assert.equal((await t.sql(`SELECT rolsuper OR rolbypassrls OR rolcreaterole x FROM pg_roles WHERE rolname='stokzo_app'`))[0].x, false); });
