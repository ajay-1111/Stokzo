import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TestShop, uuid, cash, age } from '../support/TestShop.js';
import { secret } from '../../src/modules/settings.js';
let t;
before(async () => { t = await TestShop.open(); });
after(() => t.close());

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
  const st = fakeStripe(); t.fake = st.http;
  const card = b => t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'stripe', password: 'demo-owner-1', ...b });
  assert.equal((await card({ values: { key: 'rk_live_good' }, password: 'wrong' })).status, 403);
  assert.equal((await card({ values: { key: 'rk_live_bad' } })).code, 'stripe');
  assert.equal((await card({ values: { key: 'rk_live_good' } })).choose.options[0].id, 'tmr_1');
  assert.equal((await card({ values: { key: 'rk_live_good', readerId: 'tmr_1' } })).ok, true);
  const view = await t.call('owner', '/api/settings');
  assert.ok(!JSON.stringify(view).includes('rk_live_good')); assert.ok(!(await t.sql('SELECT value FROM secrets'))[0].value.includes('good'));
  assert.equal(await t.in(() => secret(t.db, t.d.shopId, 'payments:stripe:key')), 'rk_live_good');
  const pay = async (next, id = uuid(), amount = 370) => { st.next = next; return { id, ...(await t.call('staff', '/api/card', { id, amount })) }; };
  const good = await pay('approve'); assert.equal(good.status, 'approved');
  assert.equal((await pay('approve', good.id)).status, 'approved'); assert.equal(Object.values(st.intents).filter(i => i.status === 'succeeded').length, 1, 'repeating a payment never charges twice');
  assert.equal((await pay('decline')).status, 'declined'); assert.equal(Object.values(st.intents).at(-1).status, 'canceled', 'a declined payment is closed');
  const off = await pay('offline'); assert.equal(off.status, 'declined'); assert.match(off.message, /offline/);
  assert.equal((await pay('false_timeout')).status, 'approved', 'a false timeout is not treated as a decline');
  const hang = await pay('hang'); assert.equal(hang.status, 'unknown');
  assert.equal((await t.call('staff', `/api/card/${hang.id}/cancel`, {})).status, 'declined');
  const late = await pay('hang'); Object.values(st.intents).at(-1).status = 'succeeded';
  assert.equal((await t.call('staff', `/api/card/${late.id}/cancel`, {})).status, 'approved', 'too late to cancel: the money was taken');
  t.fake = async () => { throw new Error('down'); };
  const down = await pay('approve'); assert.equal(down.status, 'unknown', 'no answer is never called declined'); t.fake = st.http;

  await t.call('staff', '/api/shift/open', { float: 0 });
  const saleId = uuid(); assert.equal((await t.call('staff', '/api/sales', { id: saleId, lines: [{ productId: t.item('Cola').id, qty: 2 }], payments: [{ method: 'card', amount: 370, attemptId: good.id }] })).total, 370);
  const line = (await t.call('staff', `/api/sales/${saleId}`)).lines[0], r = { id: uuid(), saleId, method: 'card', reason: 'Flat', restock: false, lines: [{ lineId: line.id, qty: 1 }], approver: { userId: t.d.mgr, pin: '2222' } };
  assert.equal((await t.call('staff', '/api/refunds', r)).total, -185); assert.equal((await t.call('staff', '/api/refunds', r)).total, -185);
  assert.deepEqual(st.refunds.map(x => x.amount), [185], 'refunded once');
  assert.equal((await t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'separate', password: 'demo-owner-1' })).ok, true);
  assert.equal(await t.in(() => secret(t.db, t.d.shopId, 'payments:stripe:key')), null, 'the key is removed when no longer used');
});


test('one approved card payment can never pay for two sales, even at the same moment', async () => {
  await t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'simulator', password: 'demo-owner-1' }); const id = uuid();
  assert.equal((await t.call('staff', '/api/card', { id, amount: 185 })).status, 'approved');
  const all = await Promise.all(Array.from({ length: 6 }, () => t.call('staff', '/api/sales', { id: uuid(), lines: [{ productId: t.item('Cola').id, qty: 1 }], payments: [{ method: 'card', amount: 185, attemptId: id }] })));
  assert.equal(all.filter(r => r.status === 200).length, 1);
});
test('practice machine: declined, unclear, then looked up', async () => {
  assert.equal((await t.call('staff', '/api/card', { id: uuid(), amount: 113 })).status, 'declined'); const id = uuid();
  assert.equal((await t.call('staff', '/api/card', { id, amount: 117 })).status, 'unknown'); assert.equal((await t.call('staff', `/api/card/${id}`)).status, 'approved');
  assert.equal((await t.call('staff', `/api/card/${uuid()}`)).code, 'missing');
});
test('without a linked machine the till says to use the separate one', async () => {
  await t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'separate', password: 'demo-owner-1' }); assert.equal((await t.call('staff', '/api/card', { id: uuid(), amount: 100 })).code, 'card_unlinked');
});
