import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop } from '../support/TestShop.js';
import { local, addDays } from '../../src/shared/Clock.js';
let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

test('payslips: private, locked once issued, emailed without amounts', async () => {
  const today = local('Europe/London').date;
  const p = await t.call('owner', '/api/payslips/draft', { beforeTax: false, userId: t.d.staff, from: addDays(today, -14), to: today, payDate: today });
  assert.equal(p.gross, Math.round((1290 * p.minutes) / 60)); assert.ok(p.minutes > 0);
  assert.equal((await t.call('staff', `/api/payslips/${p.id}.pdf`)).status, 404, 'drafts are hidden');
  const e = await t.call('owner', '/api/payslips/edit', { id: p.id, gross: p.gross, tax: 1000, ni: 500, pension: 300, other: 0 });
  assert.equal(e.net, p.gross - 1800);
  assert.equal((await t.call('owner', '/api/payslips/issue', { id: p.id })).code, 'check');
  assert.equal((await t.call('owner', '/api/payslips/issue', { id: p.id, figuresChecked: true })).status, 'issued');
  assert.equal((await t.call('owner', '/api/payslips/edit', { id: p.id, gross: 1, tax: 0, ni: 0, pension: 0, other: 0 })).code, 'locked');
  await assert.rejects(t.sql('UPDATE payslips SET gross=1, net=-1799 WHERE id=$1', p.id), /locked/); await assert.rejects(t.sql('DELETE FROM payslips WHERE id=$1', p.id), /locked/);
  assert.equal((await t.call('staff', '/api/my/payslips')).list.length, 1);
  const pdf = await t.call('staff', `/api/payslips/${p.id}.pdf`, null, { raw: true });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await t.call('manager', `/api/payslips/${p.id}.pdf`)).status, 404);
  await t.call('owner', '/api/payslips/sent', { id: p.id }); await t.call('owner', '/api/payslips/sent', { id: p.id });
  const sent = await t.mail();
  const mine = sent.filter(m => m.to === 'staff@demo.test' && /payslip|wages/.test(m.subject));
  assert.equal(mine.length, 2); assert.ok(!mine.some(m => /£/.test(m.text + m.html)));
  const c = await t.call('owner', '/api/payslips/correct', { id: p.id, note: 'Missed an hour' });
  assert.equal((await t.call('owner', '/api/payslips/edit', { id: c.id, gross: 1290, tax: 0, ni: 0, pension: 0, other: 0 })).net, 1290);
});


test('hours: clock in and out, query, correct, approve, and lock once paid', async () => {
  assert.equal((await t.call('manager', '/api/clock', {})).clockedIn, true); assert.equal((await t.call('manager', '/api/clock', { breakMinutes: 0 })).clockedIn, false);
  const h = (await t.call('manager', '/api/my/hours')).list[0]; assert.equal((await t.call('manager', '/api/my/hours/query', { id: h.id, query: 'I started at 9' })).ok, true);
  assert.equal((await t.call('staff', '/api/my/hours/query', { id: h.id, query: 'x' })).status, 404, 'not somebody else’s');
  const at = new Date(Date.now() - 864e5), edit = b => t.call('owner', '/api/hours', { id: h.id, startedAt: at.toISOString(), endedAt: new Date(+at + 4 * 36e5).toISOString(), breakMinutes: 15, approve: true, ...b });
  assert.equal((await edit({ endedAt: at.toISOString() })).status, 400); assert.equal((await edit({ breakMinutes: 999 })).status, 400); assert.equal((await edit({})).ok, true);
  const row = (await t.call('owner', '/api/hours')).list.find(x => x.id === h.id); assert.deepEqual([row.minutes, row.approved, row.query], [225, true, null]);
  const today = local('Europe/London').date, p = await t.call('owner', '/api/payslips/draft', { beforeTax: false, userId: t.d.mgr, from: addDays(today, -3), to: today, payDate: today }); assert.equal(p.gross, Math.round(1450 * 225 / 60));
  assert.equal((await edit({})).code, 'locked'); assert.equal((await t.call('owner', '/api/payslips/discard', { id: p.id })).ok, true); assert.equal((await edit({})).ok, true);
});
test('salaried staff, pay below the minimum, and impossible figures', async () => {
  const today = local('Europe/London').date, m = (await t.call('owner', '/api/staff')).list.find(x => x.id === t.d.mgr);
  await t.call('owner', '/api/staff', { ...m, payType: 'salaried', payRate: 2400000 }); const p = await t.call('owner', '/api/payslips/draft', { beforeTax: false, userId: t.d.mgr, from: today, to: today, payDate: today }); assert.equal(p.gross, 200000);
  assert.equal((await t.call('owner', '/api/payslips/edit', { id: p.id, gross: 100, tax: 200, ni: 0, pension: 0, other: 0 })).status, 400);
  assert.equal((await t.call('owner', '/api/payslips/edit', { id: p.id, gross: 200000, tax: 0, ni: 0, pension: 0, other: 5 })).status, 400, 'another deduction needs a reason');
  assert.equal((await t.call('owner', '/api/staff', { ...m, payRate: 500 })).belowMinimum, true); assert.equal((await t.call('owner', '/api/payslips/draft', { beforeTax: false, userId: t.d.mgr, from: '2026-13-01', to: today, payDate: today })).status, 400);
});
