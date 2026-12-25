import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop, uuid, cash, age } from '../support/TestShop.js';
import { local, addDays } from '../../src/shared/Clock.js';
import { morningList } from '../../src/modules/stock.js';
import { dailySummary, toCsv } from '../../src/modules/reports.js';
import { verifyRecords, checkSeal } from '../../src/modules/records.js';
import { message, renderEmail, PICTURES } from '../../src/modules/mail.js';
import { Jobs } from '../../src/server/Jobs.js';

let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

const shopRow = () => t.in(() => t.db.get('SELECT * FROM shops WHERE id=?', t.d.shopId));

test('every way of grouping a report adds up to the same total', async () => {
  const today = local('Europe/London').date, q = `from=${addDays(today, -40)}&to=${today}`; await t.sell('staff', [{ productId: t.item('Merlot').id, qty: 1 }]); let first;
  for (const g of ['day', 'week', 'month', 'year', 'hour', 'category', 'product', 'staff', 'payment']) { const r = await t.call('owner', `/api/reports?${q}&group=${g}`); first ??= r.totals.sales; assert.equal(r.totals.sales, first); assert.equal(r.rows.reduce((a, x) => a + x.sales, 0), first, g); assert.ok(r.rows.length && typeof r.rows[0].label === 'string', g); }
  const [x] = await t.sql('SELECT SUM(total)::int n FROM sales'); assert.equal(first, x.n);
  const csv = await (await t.call('owner', `/api/reports?${q}&group=product&format=csv`, null, { raw: true })).text(); assert.match(csv, /"Merlot 75cl"/); assert.ok(toCsv({ group: 'product', rows: [{ label: '=cmd()', items: 1, sales: 1, vat: 0, profit: -5, unmatched: 0 }] }).includes(`"'=cmd()"`), 'formulas are made harmless');
  for (const bad of ['from=x&to=y', `from=${today}&to=2020-01-01`, `${q}&group=constructor`]) assert.equal((await t.call('owner', `/api/reports?${bad}`)).status, 400, bad); assert.equal((await t.call('manager', `/api/reports?${q}`)).status, 403);
});
test('the live dashboard counts today and pushes changes', async () => {
  const d = await t.call('owner', '/api/dashboard'); assert.ok(d.sales > 0 && d.top.length && d.drawers.length === 1); const r = await fetch(t.base + '/api/events', { headers: { Cookie: t.jar.owner } }), read = r.body.getReader(), text = async () => new TextDecoder().decode((await read.read()).value); await text();
  const wait = text(); await t.sell('staff', [{ productId: t.item('Cola').id, qty: 1 }]); assert.match(await wait, /changed/); await read.cancel(); assert.equal((await t.call('owner', '/api/dashboard')).sales, d.sales + 185);
});
test('records: refusals are encrypted, searched and downloaded', async () => {
  await t.call('staff', '/api/log', { kind: 'refusal', detail: 'Red coat, no ID', note: 'Calm' }); assert.ok(!(await t.sql('SELECT detail FROM log_entries'))[0].detail.includes('Red')); assert.equal((await t.call('manager', '/api/logs')).entries[0].detail, 'Red coat, no ID');
  const today = local('Europe/London').date, a = await t.call('owner', `/api/audit?from=${today}&to=${today}&action=logged_refusal`); assert.equal(a.rows.length, 1); assert.ok(a.actions.includes('sale')); assert.match(await (await t.call('owner', `/api/audit?from=${today}&to=${today}&format=csv`, null, { raw: true })).text(), /logged_refusal/); assert.equal((await t.call('staff', '/api/log', { kind: 'x', detail: 'y' })).status, 400);
});
test('the morning email carries a seal', async () => {
  const shop = await shopRow();
  const s = await t.in(() => dailySummary(t.db, shop, '5-abc')); assert.match(s.body, /You took £.*Record seal: 5-abc/s); assert.match(renderEmail(s.view), /Record seal: 5-abc/);
});
test('morning jobs run once a day, on however many servers', async () => {
  await t.mail(); await t.sql(`INSERT INTO settings VALUES ($1,'stock','{"alertHour":0,"coverDays":7}')`, t.d.shopId); const jobs = () => new Jobs({ db: t.db, send: async m => { t.sent.push(m); return 'sent'; }, appUrl: 'https://shop.example', log: e => t.logs.push(e) });
  await Promise.all([jobs().daily(), jobs().daily()]); await jobs().daily(); const m = await t.mail(); assert.equal(m.filter(x => /^Yesterday at/.test(x.subject)).length, 1); assert.equal(m.filter(x => /^Stock list/.test(x.subject)).length, 3); assert.equal(t.logs.filter(l => l.event === 'tidied').length, 1); assert.ok(!t.logs.some(l => l.level === 'error'), JSON.stringify(t.logs.find(l => l.level === 'error')));
});
test('emails: safe, pictured, encrypted while waiting, and tried again', async () => {
  for (const pic of PICTURES) { const m = message({ view: JSON.stringify({ pic, title: 'x', lead: 'x', shop: 'x' }) }, {}); assert.equal(m.attachments[0].content.subarray(1, 4).toString(), 'PNG', pic); }
  const bad = renderEmail({ pic: 'low', shop: '<b>x</b>', title: '<script>1</script>', lead: '"', button: 'Go', link: 'https://evil.example/x', groups: [{ title: '<i>', items: [['<img>', 'a', 'b']] }] }, { appUrl: 'https://shop.example' }); assert.doesNotMatch(bad, /<script|<img>|<i>|<b>x|evil/); assert.doesNotMatch(renderEmail({ pic: 'low', button: 'Go' }, { appUrl: 'javascript:alert(1)' }), /javascript/); assert.equal(message({ recipient: 'a', subject: 's', body: 'b', view: null }, {}).html, undefined);
  await t.in(async () => { const { queueEmail, flushOutbox } = await import('../../src/modules/notify.js'); await queueEmail(t.db, t.d.shopId, 'who@demo.test', 'Hello\r\nBcc: x@evil.example', 'Private words', 'one'); await queueEmail(t.db, t.d.shopId, 'who@demo.test', 'Again', 'x', 'one'); const [row] = await t.sql(`SELECT * FROM outbox WHERE dedupe_key LIKE '%:one'`); assert.ok(!/who@|Private/.test(JSON.stringify(row)) && !/[\r\n]/.test(row.subject));
    await flushOutbox(t.db, { send: async () => { throw new Error('down'); } }); assert.equal((await t.sql('SELECT status FROM outbox WHERE id=$1', row.id))[0].status, 'queued'); await t.sql('UPDATE outbox SET next_at=now()'); assert.equal((await t.mail()).at(-1).text, 'Private words'); });
});
test('tampering behind the app’s back is found', async () => {
  const check = () => t.in(() => verifyRecords(t.db)), v = await check(); assert.deepEqual(v.problems, []); assert.ok(v.sales > 1000 && await t.in(() => checkSeal(t.db, v.seal))); assert.equal((await t.call('owner', '/api/records/check', { seal: v.seal })).sealOk, true);
  const [line] = await t.sql('SELECT * FROM sale_lines ORDER BY id LIMIT 1'), [last] = await t.sql('SELECT * FROM audit_log ORDER BY id DESC LIMIT 1'); await t.sql('ALTER TABLE sale_lines DISABLE TRIGGER USER'); await t.sql('ALTER TABLE audit_log DISABLE TRIGGER USER');
  await t.sql('UPDATE sale_lines SET line_total=1 WHERE id=$1', line.id); assert.match((await check()).problems[0], /Sale .* was changed/); await t.sql('UPDATE sale_lines SET line_total=$1 WHERE id=$2', line.line_total, line.id); assert.ok((await check()).ok);
  await t.sql('DELETE FROM audit_log WHERE id=$1', last.id); assert.match((await check()).problems[0], /removed from the end/); await t.sql('UPDATE audit_heads SET seq=$1, mac=(SELECT mac FROM audit_log WHERE id=$1)', last.id - 1); assert.ok((await check()).ok, 'a careful thief can hide the cut inside the database'); assert.equal(await t.in(() => checkSeal(t.db, `${last.id}-${last.mac.slice(0, 16)}`)), false, 'but the seal in the owner’s inbox still gives it away');
  await t.sql(`UPDATE audit_log SET detail='{}' WHERE id=$1`, last.id - 3); assert.equal((await check()).ok, false);
});
test('stopping the server lets a job that has begun finish first', async () => {
  const said = []; let done = false; const slow = { all: async () => { await new Promise(r => setTimeout(r, 300)); done = true; return []; } }, j = new Jobs({ db: slow, send: async () => 'sent', appUrl: 'https://x.test', log: e => said.push(e) }); j.start(); await j.stop(); assert.ok(done, 'it waited'); assert.ok(!said.some(e => e.event === 'notices_failed'));
});
