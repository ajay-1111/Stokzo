import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { openDb, local, addDays } from '../src/core.js';
import { createApp } from '../src/server.js';
import { demo } from '../scripts/setup.js';
import { flushOutbox } from '../src/notify.js';
import { withDemand, morningList } from '../src/stock.js';
import { lineTotal, vatInside, oldEnough, withinHours, validBarcode, normaliseScan, barcodeForms } from '../public/rules.js';
import { kickBytes } from '../src/hardware.js';
import { totp, verifyRecords, checkSeal } from '../src/vault.js';
import { settings, secret } from '../src/settings.js';
import { insights } from '../src/insights.js';
import { message, renderEmail, PICTURES } from '../src/mail.js';
import { dailySummary } from '../src/reports.js';
const DRAWER_KICK = kickBytes();

let db, srv, base, d, fake;
const jar = {};
async function call(who, path, body, raw) {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: jar[who] ?? '' }, body: body && JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  return raw ? r : { status: r.status, ...(await r.json().then(j => (Array.isArray(j) ? { list: j } : j))) };
}
const item = n => d.items.find(i => i.name.startsWith(n));
const cash = (amount, tendered) => [{ method: 'cash', amount, tendered }];
const age = { method: 'looks25' };
const stockOf = id => db.get('SELECT SUM(qty) q FROM stock_movements WHERE product_id=?', id).q;

before(async () => {
  db = openDb(':memory:'); d = demo(db);
  db.run(`UPDATE shops SET alcohol_from='00:00', alcohol_to='00:00'`); // tests can run at any hour
  db.run(`INSERT INTO settings VALUES (?,'printer','{"mode":"network","address":"192.168.1.50"}')`, d.shopId);
  srv = createApp({ db, http: (...a) => fake(...a), cardTiming: { waitMs: 200, pollMs: 10 } }); await new Promise(r => srv.listen(0, r)); base = `http://localhost:${srv.address().port}`;
  for (const w of ['owner', 'manager', 'staff']) assert.equal((await call(w, '/api/login', { email: `${w}@demo.test`, password: `demo-${w}-1` })).status, 200);
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); });

test('shared rules', () => {
  assert.equal(lineTotal(250, 5, 4, 900), 1150);
  assert.equal(vatInside(1200, 20), 200);
  assert.equal(oldEnough('alcohol', '2008-12-24', '2026-12-24'), true);
  assert.equal(oldEnough('alcohol', '2008-12-25', '2026-12-24'), false);
  assert.equal(oldEnough('tobacco', '2008-12-31', '2027-01-01'), true);
  assert.equal(oldEnough('tobacco', '2009-01-01', '2027-01-01'), false);
  assert.equal(oldEnough('tobacco', '2009-01-01', '2040-01-01'), false, 'never old enough');
  assert.equal(oldEnough('alcohol', '2009-01-01', '2040-01-01'), true);
  assert.equal(oldEnough('alcohol', '2000-02-31', '2026-12-24'), false);
  assert.ok(withinHours('10:00', '02:00', '01:30') && !withinHours('08:00', '23:00', '23:00'));
  assert.ok(validBarcode('5000000000012') && !validBarcode('5000000000013'));
  assert.equal(normaliseScan('https://id.example.com/01/05000000000012/10/ABC?17=270101'), '5000000000012');
  assert.equal(normaliseScan('5000000000012'), '5000000000012');
  assert.ok(barcodeForms('05000000000012').includes('5000000000012'));
  assert.equal(normaliseScan('0105000000000012172701011'), '5000000000012');
  const p = withDemand({ sold: 336, stock: 48, lead_days: 3, safety_stock: 12, case_size: 24, first_at: '2020-01-01' });
  assert.deepEqual([p.perDay, p.reorderAt, p.low, p.suggest], [12, 48, true, 96]);
});

test('selling needs a shift, an age check and the right money', async () => {
  const gin = item('London gin'), s = { id: uuid(), lines: [{ productId: gin.id, qty: 1 }], payments: cash(1850, 2000) };
  assert.equal((await call('staff', '/api/sales', { ...s, age })).code, 'no_shift');
  assert.equal((await call('staff', '/api/shift/open', { float: 10000 })).status, 200);
  assert.equal((await call('staff', '/api/sales', s)).code, 'age_needed');
  const today = local('Europe/London').date;
  assert.equal((await call('staff', '/api/sales', { ...s, age: { method: 'id', dob: addDays(today, -6000) } })).code, 'too_young');
  assert.equal((await call('staff', '/api/sales', { ...s, age, payments: cash(100) })).code, 'payment_total');
  const had = stockOf(gin.id), ok = await call('staff', '/api/sales', { ...s, age });
  assert.deepEqual([ok.total, ok.change, stockOf(gin.id)], [1850, 150, had - 1]);
  const again = await call('staff', '/api/sales', { ...s, age });
  assert.ok(again.duplicate); assert.equal(stockOf(gin.id), had - 1, 'a repeated sale is counted once');
});

test('cash opens the drawer once; card does not', async () => {
  const headers = { Authorization: `Bearer ${d.agent}`, 'Content-Type': 'application/json' };
  const jobs = async () => (await (await fetch(base + '/api/print-jobs', { headers })).json()).jobs;
  const [job] = await jobs();
  assert.ok(Buffer.from(job.data, 'base64').subarray(0, 5).equals(DRAWER_KICK));
  assert.equal((await jobs()).length, 0);
  const id = uuid(), cola = item('Cola');
  assert.equal((await call('staff', '/api/card', { id, amount: 185 })).status, 'approved');
  const sale = { id: uuid(), lines: [{ productId: cola.id, qty: 1 }], payments: [{ method: 'card', amount: 185, attemptId: id }] };
  assert.equal((await call('staff', '/api/sales', sale)).total, 185);
  assert.ok(!Buffer.from((await jobs())[0].data, 'base64').subarray(0, 5).equals(DRAWER_KICK));
  assert.equal((await call('staff', '/api/sales', { ...sale, id: uuid() })).code, 'card', 'one approval pays for one sale');
  assert.equal((await fetch(base + '/api/print-jobs')).status, 401);
});

test('manual sales: limit, approval, age rule, matching and learning the barcode', async () => {
  const line = { manual: true, categoryId: 2, price: 1299, qty: 1, reason: 'not_found', barcode: '5000000000999' };
  assert.equal((await call('staff', '/api/sales', { id: uuid(), lines: [line], payments: cash(1299) })).code, 'age_needed');
  assert.equal((await call('staff', '/api/sales', { id: uuid(), age, lines: [line], payments: cash(1299) })).total, 1299);
  const big = { id: uuid(), age, lines: [{ ...line, price: 90000, barcode: null }], payments: cash(90000) };
  assert.equal((await call('staff', '/api/sales', big)).code, 'over_limit');
  assert.equal((await call('staff', '/api/sales', { ...big, approver: { userId: d.ownerId, pin: '9999' } })).code, 'approval');
  assert.equal((await call('staff', '/api/sales', { ...big, approver: { userId: d.ownerId, pin: '1111' } })).status, 200);
  const list = (await call('manager', '/api/manual')).list, merlot = item('Merlot'), had = stockOf(merlot.id);
  const l = list.find(x => x.barcode);
  assert.equal((await call('manager', '/api/manual', { lineId: l.id, productId: merlot.id })).learned, true);
  assert.equal(stockOf(merlot.id), had - 1);
  assert.equal((await call('manager', '/api/manual', { lineId: l.id, productId: merlot.id })).code, 'done');
  assert.ok((await call('staff', '/api/products')).list.find(p => p.id === merlot.id).codes.includes('5000000000999'));
});

test('offline sales are kept and flagged, never lost', async () => {
  const s = { id: uuid(), offline: true, createdAt: new Date(Date.now() - 6e5).toISOString(), soldBy: d.mgr, lines: [{ productId: item('Cola').id, qty: 2, lineTotal: 300 }], payments: cash(300) };
  const r = await call('staff', '/api/sales', s);
  assert.equal(r.total, 300);
  assert.deepEqual(r.flags.sort(), ['no_shift', 'price_changed', 'synced_by_other']);
  const idSale = { id: uuid(), age: { method: 'id_checked' }, lines: [{ productId: item('London gin').id, qty: 1 }], payments: cash(1850) };
  assert.equal((await call('manager', '/api/shift/open', { float: 0 })).status, 200);
  assert.equal((await call('manager', '/api/sales', idSale)).code, 'age_needed', 'online sales must send the date for checking');
  assert.deepEqual((await call('manager', '/api/sales', { ...idSale, offline: true, createdAt: new Date().toISOString() })).flags, []);
});

test('refunds are new entries, need approval and cannot exceed the sale', async () => {
  const ale = item('Pale ale'), id = uuid();
  await call('staff', '/api/sales', { id, age, lines: [{ productId: ale.id, qty: 5 }], payments: cash(1150) });
  const line = (await call('staff', `/api/sales/${id}`)).lines[0];
  const r = { saleId: id, method: 'cash', reason: 'Damaged', restock: true, lines: [{ lineId: line.id, qty: 2 }] };
  assert.equal((await call('staff', '/api/refunds', r)).code, 'approval');
  const approver = { userId: d.mgr, pin: '2222' };
  const a = await call('staff', '/api/refunds', { ...r, approver }), b = await call('staff', '/api/refunds', { ...r, approver, lines: [{ lineId: line.id, qty: 3 }] });
  assert.equal(a.total + b.total, -1150);
  assert.equal((await call('staff', '/api/refunds', { ...r, approver })).status, 400);
  assert.throws(() => db.run('DELETE FROM sales WHERE id=?', id), /permanent/);
  assert.throws(() => db.run('UPDATE sale_lines SET line_total=0'), /permanent/);
});

test('shift close reveals expected cash only after counting', async () => {
  await call('staff', '/api/drawer', { kind: 'safe_drop', amount: 5000, reason: 'Safe' });
  // 100.00 float + 18.50 gin + 12.99 + 900.00 manual + 11.50 ale - 11.50 refunds - 50.00 to safe
  const r = await call('staff', '/api/shift/close', { counted: 98000 });
  assert.equal(r.expected, 10000 + 1850 + 1299 + 90000 - 5000); assert.equal(r.difference, 98000 - r.expected);
});

test('people only see what they should', async () => {
  for (const p of ['/api/dashboard', '/api/staff', '/api/payslips', '/api/reports?from=2026-01-01&to=2026-12-31', '/api/manual', '/api/logs']) assert.equal((await call('staff', p)).status, 403, p);
  assert.equal((await call('manager', '/api/staff')).status, 403);
  assert.equal((await call('staff', '/api/products')).list[0].cost, undefined);
  assert.equal((await call('nobody', '/api/products')).status, 401);
  jar.pin = jar.staff; const keep = jar.staff;
  assert.equal((await call('pin', '/api/switch', { userId: d.ownerId, pin: '1111' })).status, 200);
  assert.equal((await call('pin', '/api/dashboard')).status, 403, 'owner PIN does not open reports');
  assert.equal((await call('pin', '/api/my/payslips')).status, 403);
  assert.equal((await call('pin', '/api/products')).list[0].cost, undefined);
  assert.equal(keep === jar.pin, false);
  await call('staff', '/api/login', { email: 'staff@demo.test', password: 'demo-staff-1' });
});

test('payslips: private, locked once issued, emailed without amounts', async () => {
  const today = local('Europe/London').date;
  const p = await call('owner', '/api/payslips/draft', { userId: d.staff, from: addDays(today, -14), to: today, payDate: today });
  assert.equal(p.gross, Math.round((1290 * p.minutes) / 60)); assert.ok(p.minutes > 0);
  assert.equal((await call('staff', `/api/payslips/${p.id}.pdf`)).status, 404, 'drafts are hidden');
  const e = await call('owner', '/api/payslips/edit', { id: p.id, gross: p.gross, tax: 1000, ni: 500, pension: 300, other: 0 });
  assert.equal(e.net, p.gross - 1800);
  assert.equal((await call('owner', '/api/payslips/issue', { id: p.id })).code, 'check');
  assert.equal((await call('owner', '/api/payslips/issue', { id: p.id, figuresChecked: true })).status, 'issued');
  assert.equal((await call('owner', '/api/payslips/edit', { id: p.id, gross: 1, tax: 0, ni: 0, pension: 0, other: 0 })).code, 'locked');
  assert.throws(() => db.run('UPDATE payslips SET net=1 WHERE id=?', p.id), /locked/);
  assert.equal((await call('staff', '/api/my/payslips')).list.length, 1);
  const pdf = await call('staff', `/api/payslips/${p.id}.pdf`, null, true);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await call('manager', `/api/payslips/${p.id}.pdf`)).status, 404);
  await call('owner', '/api/payslips/sent', { id: p.id }); await call('owner', '/api/payslips/sent', { id: p.id });
  const sent = []; await flushOutbox(db, async m => { sent.push(m); return 'sent'; });
  const mine = sent.filter(m => m.recipient === 'staff@demo.test' && /payslip|wages/.test(m.subject));
  assert.equal(mine.length, 2); assert.ok(!mine.some(m => /£|\d+\.\d\d/.test(m.body)));
  const c = await call('owner', '/api/payslips/correct', { id: p.id, note: 'Missed an hour' });
  assert.equal((await call('owner', '/api/payslips/edit', { id: c.id, gross: 1290, tax: 0, ni: 0, pension: 0, other: 0 })).net, 1290);
});

test('cost rises suggest a price that keeps the margin', async () => {
  const w = (await call('staff', '/api/stock/receive', { lines: [{ productId: item('Cola').id, qty: 24, cost: 101 }] })).warnings[0];
  assert.ok(w.marginNow < w.marginBefore && w.suggestedPrice > w.price);
});

test('reports agree with each other, and the morning list goes out once', async () => {
  const today = local('Europe/London').date, q = `from=${addDays(today, -40)}&to=${today}`;
  const sums = await Promise.all(['day', 'week', 'month', 'hour', 'category', 'product', 'staff', 'payment'].map(async g => { const r = await call('owner', `/api/reports?${q}&group=${g}`); return [r.totals.sales, r.rows.reduce((t, x) => t + x.sales, 0)]; }));
  for (const [a, b] of sums) { assert.equal(a, sums[0][0]); assert.equal(b, a); }
  const csv = await (await call('owner', `/api/reports?${q}&group=product&format=csv`, null, true)).text();
  assert.match(csv, /Merlot/);
  const dash = await call('owner', '/api/dashboard'); assert.ok(dash.sales > 0);
  const shop = db.get('SELECT * FROM shops'), n = () => db.get(`SELECT COUNT(*) n FROM outbox WHERE dedupe_key LIKE 'list:%'`).n;
  morningList(db, shop); const first = n(); morningList(db, shop); assert.ok(first > 0); assert.equal(n(), first);
});

/** A stand-in for Stripe that keeps real state, so double charges would show. */
function fakeStripe() {
  const s = { intents: {}, keys: {}, refunds: [], next: 'approve', reader: { id: 'tmr_1', label: 'Counter', status: 'online', action: null } };
  s.http = async (url, o) => {
    const p = new URL(url).pathname.replace('/v1', ''), f = Object.fromEntries(o.body ?? []), idem = o.headers['Idempotency-Key'];
    const ok = v => new Response(JSON.stringify(v)), bad = code => new Response(JSON.stringify({ error: { code } }), { status: 400 });
    if (o.headers.Authorization !== 'Bearer rk_live_good') return new Response('{}', { status: 401 });
    if (p === '/terminal/readers') return ok({ data: [s.reader] });
    if (p === '/payment_intents') { if (!s.keys[idem]) { const id = 'pi_' + Object.keys(s.intents).length; s.intents[id] = { id, amount: Number(f.amount), status: 'requires_payment_method' }; s.keys[idem] = id; } return ok(s.intents[s.keys[idem]]); }
    if (p.endsWith('/process_payment_intent')) {
      if (s.next === 'offline') return bad('terminal_reader_offline');
      const pi = s.intents[f.payment_intent]; s.reader.action = { process_payment_intent: { payment_intent: pi.id }, status: 'in_progress' };
      if (s.next === 'approve' || s.next === 'false_timeout') { pi.status = 'succeeded'; s.reader.action.status = 'succeeded'; }
      if (s.next === 'decline') Object.assign(s.reader.action, { status: 'failed', failure_code: 'card_declined' });
      return s.next === 'false_timeout' ? bad('terminal_reader_timeout') : ok(s.reader);
    }
    if (p.endsWith('/cancel_action')) { s.reader.action = null; return ok(s.reader); }
    if (p.endsWith('/cancel')) { const pi = s.intents[p.split('/')[2]]; if (pi.status === 'succeeded') return bad('intent_invalid_state'); pi.status = 'canceled'; return ok(pi); }
    if (p === '/refunds') { if (!s.refunds.some(x => x.idem === idem)) s.refunds.push({ idem, amount: Number(f.amount) }); return ok({ id: 're_1' }); }
    if (p.startsWith('/payment_intents/')) return ok(s.intents[p.split('/')[2]]);
    return ok(s.reader);
  };
  return s;
}
test('a Stripe card machine: set up, approve, decline, unclear results, cancel and refund', async () => {
  const st = fakeStripe(); fake = st.http;
  const card = b => call('owner', '/api/settings/card', { provider: 'stripe', password: 'demo-owner-1', ...b });
  assert.equal((await card({ key: 'rk_live_good', password: 'wrong' })).status, 403);
  assert.equal((await card({ key: 'rk_live_bad' })).code, 'stripe');
  assert.equal((await card({ key: 'rk_live_good' })).chooseReader[0].id, 'tmr_1');
  assert.equal((await card({ key: 'rk_live_good', readerId: 'tmr_1' })).ok, true);
  const view = await call('owner', '/api/settings');
  assert.ok(!JSON.stringify(view).includes('rk_live_good')); assert.ok(!db.get('SELECT value FROM secrets').value.includes('good'));
  assert.equal(secret(db, d.shopId, 'stripe'), 'rk_live_good');
  const pay = async (next, id = uuid(), amount = 370) => { st.next = next; return { id, ...(await call('staff', '/api/card', { id, amount })) }; };
  const good = await pay('approve'); assert.equal(good.status, 'approved');
  assert.equal((await pay('approve', good.id)).status, 'approved'); assert.equal(Object.values(st.intents).filter(i => i.status === 'succeeded').length, 1, 'repeating a payment never charges twice');
  assert.equal((await pay('decline')).status, 'declined'); assert.equal(Object.values(st.intents).at(-1).status, 'canceled', 'a declined payment is closed');
  const off = await pay('offline'); assert.equal(off.status, 'declined'); assert.match(off.message, /offline/);
  assert.equal((await pay('false_timeout')).status, 'approved', 'a false timeout is not treated as a decline');
  const hang = await pay('hang'); assert.equal(hang.status, 'unknown');
  assert.equal((await call('staff', `/api/card/${hang.id}/cancel`, {})).status, 'declined');
  const late = await pay('hang'); Object.values(st.intents).at(-1).status = 'succeeded';
  assert.equal((await call('staff', `/api/card/${late.id}/cancel`, {})).status, 'approved', 'too late to cancel: the money was taken');
  fake = async () => { throw new Error('down'); };
  const down = await pay('approve'); assert.equal(down.status, 'unknown', 'no answer is never called declined'); fake = st.http;

  await call('staff', '/api/shift/open', { float: 0 });
  const saleId = uuid(); assert.equal((await call('staff', '/api/sales', { id: saleId, lines: [{ productId: item('Cola').id, qty: 2 }], payments: [{ method: 'card', amount: 370, attemptId: good.id }] })).total, 370);
  const line = (await call('staff', `/api/sales/${saleId}`)).lines[0], r = { id: uuid(), saleId, method: 'card', reason: 'Flat', restock: false, lines: [{ lineId: line.id, qty: 1 }], approver: { userId: d.mgr, pin: '2222' } };
  assert.equal((await call('staff', '/api/refunds', r)).total, -185); assert.equal((await call('staff', '/api/refunds', r)).total, -185);
  assert.deepEqual(st.refunds.map(x => x.amount), [185], 'refunded once');
  assert.equal((await call('owner', '/api/settings/card', { provider: 'separate', password: 'demo-owner-1' })).ok, true);
  assert.equal(secret(db, d.shopId, 'stripe'), null, 'the key is removed when no longer used');
});

test('settings are checked, and only owners change them', async () => {
  const set = (who, key, value) => call(who, '/api/settings', { key, value });
  const p = { mode: 'network', address: '192.168.1.60', port: 9100, name: '', width: 32, pound: 'cp437', cut: false };
  assert.equal((await set('manager', 'printer', p)).status, 403);
  assert.equal((await set('owner', 'printer', { ...p, address: '8.8.8.8' })).status, 400);
  assert.equal((await set('owner', 'printer', { ...p, mode: 'windows', name: 'x & del' })).status, 400);
  assert.equal((await set('owner', 'constructor', {})).status, 400);
  assert.equal((await set('owner', 'printer', p)).ok, true);
  assert.equal((await set('owner', 'drawer', { openOnCard: true, pin: 1, pulse: 100 })).ok, true);
  assert.deepEqual([...kickBytes(settings(db, d.shopId).drawer)], [0x1b, 0x70, 1, 50, 0xfa]);
});

test('two-step sign-in, recovery codes and other websites', async () => {
  const go = b => call('owner', '/api/two-step', { password: 'demo-owner-1', ...b }), step = Math.floor(Date.now() / 30000);
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Math.floor(1111111109 / 30)), '081804', 'matches the published test value');
  const { secret: key } = await go({ step: 'start' });
  const { codes } = await go({ step: 'confirm', code: totp(key, step) });
  const login = b => call('o2', '/api/login', { email: 'owner@demo.test', password: 'demo-owner-1', ...b });
  assert.equal((await login({})).needsCode, true); assert.equal(jar.o2, undefined);
  assert.equal((await login({ code: totp(key, step) })).status, 401, 'a code cannot be used twice');
  assert.equal((await login({ code: codes[0] })).ok, true); assert.equal((await login({ code: codes[0] })).status, 401);
  assert.equal((await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })).status, 403);
});

test('tampering behind the app’s back is found', () => {
  const v = verifyRecords(db); assert.deepEqual(v.problems, []); assert.ok(v.sales > 5 && checkSeal(db, v.seal));
  const last = db.get('SELECT * FROM audit_log ORDER BY id DESC LIMIT 1'), sale = db.get(`SELECT entity FROM audit_log WHERE action='sale'`).entity, line = db.get('SELECT * FROM sale_lines WHERE sale_id=?', sale);
  db.raw.exec('DROP TRIGGER lines_no_update; DROP TRIGGER audit_no_delete; DROP TRIGGER audit_no_update');
  db.raw.prepare('UPDATE sale_lines SET line_total=1 WHERE id=?').run(line.id);
  assert.match(verifyRecords(db).problems[0], /Sale .* was changed/);
  db.raw.prepare('UPDATE sale_lines SET line_total=? WHERE id=?').run(line.line_total, line.id); assert.ok(verifyRecords(db).ok);
  db.raw.prepare('DELETE FROM audit_log WHERE id=?').run(last.id); assert.equal(checkSeal(db, v.seal), false, 'cutting off the end breaks the old seal');
  db.raw.prepare(`UPDATE audit_log SET detail='{}' WHERE id=?`).run(last.id - 3); assert.equal(verifyRecords(db).ok, false);
});

test('insights explain themselves, and the daily email carries a seal', () => {
  db.run('UPDATE products SET cost=price WHERE id=?', item('Tonic').id); // sold at a loss once VAT is taken off
  const shop = db.get('SELECT * FROM shops'), i = insights({ db, shop });
  assert.ok(i.some(x => /less than 10% margin/.test(x.title) && x.why.includes('Tonic')) && i.every(x => x.why.length > 20));
  assert.match(dailySummary(db, shop, '5-abc').body, /You took £.*Record seal: 5-abc/s);
});

test('owners and employees have separate doors, and permissions are enforced by the server', async () => {
  const go = (email, password, as) => call('door', '/api/login', { email: `${email}@demo.test`, password, as });
  assert.equal((await go('staff', 'demo-staff-1', 'owner')).code, 'wrong_door'); assert.equal(jar.door, undefined);
  assert.equal((await go('owner', 'demo-owner-1', 'team')).code, 'wrong_door');
  assert.equal((await go('staff', 'wrong', 'owner')).code, 'wrong', 'a wrong password never reveals the role');
  assert.equal((await go('staff', 'demo-staff-1', 'team')).ok, true); assert.equal((await go('manager', 'demo-manager-1', 'team')).ok, true);
  const u = (await call('owner', '/api/staff')).list.find(x => x.role === 'staff'), saved = await call('owner', '/api/staff', { ...u, perms: { sell: false, drawer: false, deliver: false, adjust: false } });
  assert.equal(saved.perms.sell, false);
  for (const [p, b] of [['/api/sales', { id: uuid() }], ['/api/card', { id: uuid(), amount: 1 }], ['/api/drawer', { kind: 'no_sale', reason: 'x' }], ['/api/stock/receive', { lines: [] }], ['/api/stock/adjust', {}]]) assert.equal((await call('staff', p, b)).status, 403, p);
  assert.equal((await call('staff', '/api/me')).user.perms.deliver, false);
  assert.equal((await call('staff', '/api/staff', { ...u })).status, 403, 'employees cannot give themselves permission');
  await call('owner', '/api/staff', { ...u, perms: {} }); assert.equal((await call('staff', '/api/drawer', { kind: 'no_sale', reason: 'x' })).status !== 403, true);
});

test('emails carry a picture and a design, stay safe, and never show pay', () => {
  const shop = db.get('SELECT * FROM shops'), pay = db.all(`SELECT * FROM outbox WHERE dedupe_key LIKE 'payslip:%' OR dedupe_key LIKE 'wages:%'`);
  assert.ok(pay.length); for (const m of pay) assert.doesNotMatch(m.view + m.body, /£/);
  const m = message(pay[0], { from: 'shop@example.com', appUrl: 'https://shop.example' });
  assert.match(m.html, /cid:payslip@stokzo/); assert.match(m.html, /href="https:\/\/shop\.example"/); assert.equal(m.attachments[0].content.subarray(1, 4).toString(), 'PNG'); assert.equal(m.text, pay[0].body);
  for (const k of PICTURES) assert.ok(message({ view: JSON.stringify({ pic: k, title: 'x', lead: 'x', shop: 'x' }) }, {}).attachments.length, k);
  const bad = renderEmail({ pic: 'low', shop: '<b>x</b>', title: '<script>1</script>', lead: '"', button: 'Go', groups: [{ title: '<i>', items: [['<img>', 'a', 'b']] }] }, { appUrl: 'javascript:alert(1)' });
  assert.doesNotMatch(bad, /<script|<img>|<i>|<b>x|javascript:/);
  assert.equal(message({ recipient: 'a', subject: 's', body: 'b', view: null }, {}).html, undefined, 'older emails still send as text');
  assert.match(renderEmail(dailySummary(db, shop, '5-abc').view), /Record seal: 5-abc/);
});

test('wrong passwords are slowed down', async () => {
  let last; for (let i = 0; i < 6; i++) last = await call('x', '/api/login', { email: 'manager@demo.test', password: 'nope' });
  assert.equal(last.status, 429);
});
