// The card machines that take the amount by themselves. Each stand-in keeps real state, so a double charge or a lost payment would show.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { TestShop, uuid } from '../support/TestShop.js';
import { payments } from '../../src/integrations/payments.js';
import { readRecipes } from '../../src/integrations/recipe.js';
import { config } from '../../src/shared/Config.js';
let t;
before(async () => { t = await TestShop.open({ days: 1 }); });
after(() => t.close());

const ok = v => new Response(JSON.stringify(v)), no = (status, v = {}) => new Response(JSON.stringify(v), { status });
/** One payment as the server hands it to a plug-in, with the numbers it saves. */
const pay = (http, more = {}) => { const o = { id: uuid(), amount: 740, ref: null, waitMs: 80, pollMs: 5, http, ...more }; o.saveRef = async r => { o.ref = r; }; return o; };

/** A stand-in for Dojo. `next` says what the customer does. */
function fakeDojo() {
  const s = { next: 'approve', intents: {}, sessions: {}, refunds: {}, calls: [] };
  s.http = async (url, o) => {
    const path = new URL(url).pathname, [, kind, id, more] = path.split('/'), b = o.body ? JSON.parse(o.body) : {}; s.calls.push(`${o.method} ${path}`);
    if (o.headers.Authorization !== 'Basic sk_sandbox_goodkey1') return no(401);
    if (!o.headers.version || !o.headers['software-house-id'] || !o.headers['reseller-id']) return no(400);
    if (kind === 'terminals') return ok([{ id: 'tm_1', status: 'Available', properties: { tid: '2241' } }]);
    if (kind === 'payment-intents' && !id) { const i = { id: `pi_${Object.keys(s.intents).length}`, status: 'Created', amount: b.amount }; s.intents[i.id] = i; return ok(i); }
    const i = s.intents[id];
    if (kind === 'payment-intents' && more === 'refunds') { s.refunds[o.headers.idempotencyKey] ??= b.amount; return ok({ refundId: 'rf_1' }); }
    if (kind === 'payment-intents' && o.method === 'DELETE') { if (i.status === 'Captured') return no(409); i.status = 'Canceled'; return ok({}); }
    if (kind === 'payment-intents') return ok(i);
    if (!id) {
      if (s.next === 'off') return no(409); const x = { id: `ts_${Object.keys(s.sessions).length}`, pay: b.details.sale.paymentIntentId, status: 'InitiateRequested' }; s.sessions[x.id] = x;
      x.status = { approve: 'Captured', decline: 'Declined', sign: 'SignatureVerificationRequired', hang: 'Initiated', cut: 'Expired' }[s.next]; if (['approve', 'cut'].includes(s.next)) s.intents[x.pay].status = 'Captured'; if (s.next === 'lost') throw new Error('cut off'); return ok(x);
    }
    const x = s.sessions[id];
    if (more === 'signature') { x.status = b.accepted ? 'Captured' : 'SignatureVerificationRejected'; if (b.accepted) s.intents[x.pay].status = 'Captured'; return ok(x); }
    if (more === 'cancel') { if (s.next === 'presented') return no(422); x.status = 'Canceled'; return ok(x); }
    return ok(x);
  };
  return s;
}
test('Dojo: approve, decline, cancel, a lost line and a machine that is off', async () => {
  const d = payments.get('dojo'), s = fakeDojo(), go = async (next, more) => { s.next = next; const o = pay(s.http, { key: 'sk_sandbox_goodkey1', terminalId: 'tm_1', ...more }); return { o, ...await d.take(o) }; };
  assert.equal((await go('approve')).status, 'approved'); const no1 = await go('decline'); assert.equal(no1.status, 'declined'); assert.match(no1.message, /another card/);
  assert.equal(Object.values(s.intents).at(-1).status, 'Canceled', 'a declined payment is closed, so it can never be charged later');
  assert.equal((await go('off')).status, 'declined'); assert.equal((await go('cut')).status, 'approved', 'the machine was cut off, but Dojo has the money');
  assert.equal((await go('lost')).status, 'unknown', 'a lost answer is never called declined');
  const h = await go('hang'); assert.equal(h.status, 'unknown'); assert.equal((await d.cancel(h.o)).status, 'declined'); const p = await go('hang'); s.next = 'presented'; const c = await d.cancel(p.o); assert.equal(c.status, 'unknown'); assert.match(c.message, /already used their card/);
  const good = await go('approve'); await d.refund({ ...good.o, id: 'same', amount: 100 }); await d.refund({ ...good.o, id: 'same', amount: 100 }); assert.deepEqual(Object.values(s.refunds), [100], 'refunded once');
  assert.equal((await d.take(pay(async () => { throw new Error('down'); }, { key: 'sk_sandbox_goodkey1' }))).status, 'declined', 'nothing had reached the machine');
});
test('Dojo through the till: the owner sets it up, and staff check a signature', async () => {
  const s = fakeDojo(); t.fake = s.http; const set = values => t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'dojo', password: 'demo-owner-1', values });
  assert.equal((await set({ key: 'nonsense' })).status, 400); assert.equal((await set({ key: 'sk_sandbox_badkey99' })).code, 'dojo'); assert.match((await set({ key: 'sk_prod_goodkey1' })).error, /not approved/, 'real payments wait for Dojo');
  assert.equal((await set({ key: 'sk_sandbox_goodkey1' })).choose.options[0].id, 'tm_1'); assert.equal((await set({ key: 'sk_sandbox_goodkey1', terminalId: 'tm_1' })).ok, true); assert.equal((await t.call('staff', '/api/me')).shop.practice, true);
  s.next = 'sign'; const id = uuid(), r = await t.call('staff', '/api/card', { id, amount: 370 }); assert.equal(r.status, 'unknown'); assert.equal(r.ask, 'signature');
  assert.equal((await t.call('staff', `/api/card/${id}/signature`, { accepted: true })).status, 'approved'); const b = uuid(); await t.call('staff', '/api/card', { id: b, amount: 370 }); assert.equal((await t.call('staff', `/api/card/${b}/signature`, { accepted: false })).status, 'declined');
  await t.call('owner', '/api/settings/integration', { kind: 'payments', provider: 'separate', password: 'demo-owner-1', values: {} });
});

/** Stand-ins for the brands described by settings files. Each returns { http, paid } and follows `next`. */
const BRANDS = {
  /** SumUp. */
  sumup: () => {
    const s = { next: 'approve', seen: {}, refunds: 0, box: { key: 'sup_sk_abcdefghij12', merchant: 'MK10CL2A', app: 'stokzo', affiliate: 'aff', machineId: 'rdr_1' } };
    s.http = async (u, o) => { const { pathname: p, searchParams: q } = new URL(u), b = o.body ? JSON.parse(o.body) : {}; if (o.headers.Authorization !== `Bearer ${s.box.key}`) return no(401);
      if (p.endsWith('/readers')) return ok({ items: [{ id: 'rdr_1', name: 'Counter', status: 'paired' }] });
      if (p.endsWith('/checkout')) { assert.equal(b.total_amount.value, 740); if (s.next === 'off') return no(422); const id = `c${Object.keys(s.seen).length}`; s.seen[id] = { approve: 'SUCCESSFUL', decline: 'FAILED' }[s.next]; if (s.next === 'lost') throw new Error('cut'); return ok({ data: { client_transaction_id: id } }); }
      if (p.endsWith('/terminate')) { for (const k in s.seen) s.seen[k] ??= 'CANCELLED'; return ok({}); } if (p.endsWith('/refunds')) { assert.equal(b.amount, 1.85); s.refunds++; return ok({ id: 'r1' }); }
      const x = s.seen[q.get('client_transaction_id')]; return x ? ok({ id: 'tx-1', status: x }) : no(404); }; return s;
  },
  /** Square. */
  square: () => {
    const s = { next: 'approve', seen: {}, refunds: 0, box: { key: 'x'.repeat(64), machineId: 'DEV1' } }, back = new Set();
    s.http = async (u, o) => { const p = new URL(u).pathname, b = o.body ? JSON.parse(o.body) : {}; if (o.headers.Authorization !== `Bearer ${s.box.key}`) return no(401);
      if (p === '/v2/devices') return ok({ devices: [{ id: 'device:DEV1', attributes: { name: 'Counter' }, status: { category: 'AVAILABLE' } }] });
      if (p === '/v2/terminals/checkouts') { assert.equal(b.checkout.amount_money.amount, 740); assert.equal(b.checkout.device_options.device_id, 'DEV1'); if (s.next === 'off') return no(400); const id = `k${Object.keys(s.seen).length}`; s.seen[id] = { approve: 'COMPLETED', decline: 'CANCELED' }[s.next] ?? 'IN_PROGRESS'; if (s.next === 'lost') throw new Error('cut'); return ok({ checkout: { id } }); }
      if (p.startsWith('/v2/payments/')) return ok({ payment: { status: 'COMPLETED' } }); if (p === '/v2/refunds') { if (!back.has(b.idempotency_key)) s.refunds++; back.add(b.idempotency_key); return ok({ refund: { id: 'r' } }); }
      const id = p.split('/')[4]; if (p.endsWith('/cancel')) s.seen[id] = 'CANCELED'; return ok({ checkout: { id, status: s.seen[id], payment_ids: ['p1'] } }); }; return s;
  },
  /** Revolut. */
  revolut: () => {
    const s = { next: 'approve', seen: {}, refunds: 0, box: { key: `sk_${'a'.repeat(24)}`, location: uuid(), machineId: 'T1' } }, back = new Set();
    s.http = async (u, o) => { const p = new URL(u).pathname, b = o.body ? JSON.parse(o.body) : {}; if (o.headers.Authorization !== `Bearer ${s.box.key}`) return no(401);
      if (p === '/api/terminals') return ok({ terminals: [{ id: 'T1', name: 'Counter', online: true }] }); if (p === '/api/orders') { assert.equal(b.amount, 740); return ok({ id: 'o1' }); }
      if (p === '/api/orders/o1/payment-intents') { if (s.next === 'off') return no(422); const id = `i${Object.keys(s.seen).length}`; s.seen[id] = { approve: 'completed', decline: 'failed' }[s.next] ?? 'processing'; if (s.next === 'lost') throw new Error('cut'); return ok({ id }); }
      if (p.startsWith('/api/payments/')) return ok({ state: 'captured' }); if (p.endsWith('/refund')) { const k = o.headers['Idempotency-Key']; if (!back.has(k)) s.refunds++; back.add(k); return ok({ id: 'r' }); }
      const id = p.split('/')[3]; if (p.endsWith('/cancel')) s.seen[id] = 'cancelled'; return ok({ state: s.seen[id], payment_id: 'p1' }); }; return s;
  },
};
for (const [brand, make] of Object.entries(BRANDS)) test(`${brand}, from its settings file: set up, approve, decline, off, lost, cancel and refund`, async () => {
  const m = payments.get(brand), s = make(), go = async next => { s.next = next; const o = pay(s.http, s.box); return { o, ...await m.take(o) }; };
  assert.equal((await m.setup({ ...s.box, machineId: '', http: s.http })).choose.options[0].name, 'Counter'); assert.deepEqual(await m.setup({ ...s.box, http: s.http }), { live: true, label: 'Counter' });
  await assert.rejects(m.setup({ ...s.box, key: 'wrong', http: s.http }), /did not accept/); await assert.rejects(m.setup({ ...s.box, machineId: 'other', http: s.http }), /not on this account/); await assert.rejects(m.setup({ ...s.box, http: async () => { throw new Error('down'); } }), /could not be reached/);
  const good = await go('approve'); assert.equal(good.status, 'approved'); assert.equal((await go('decline')).status, 'declined'); assert.equal((await go('off')).status, 'declined');
  assert.equal((await go('lost')).status, 'unknown', 'a lost answer is never called declined'); const h = await go('hang'); assert.equal(h.status, 'unknown'); assert.equal((await m.cancel(h.o)).status, 'declined');
  const r = { ...good.o, id: uuid(), amount: 185 }; await m.refund(r); assert.equal(s.refunds, 1); if (brand !== 'sumup') { await m.refund(r); assert.equal(s.refunds, 1, 'refunded once'); }
  await assert.rejects(m.refund({ ...r, http: async () => { throw new Error('down'); } }), brand === 'sumup' ? /before trying again/ : /will not refund twice/);
});
test('a new brand is one more settings file, and a file with a mistake stops the server with a clear reason', () => {
  const folder = mkdtempSync(`${tmpdir()}/machines-`), good = JSON.parse(readFileSync(new URL('../../config/card-machines/square.json', import.meta.url), 'utf8')), write = v => writeFileSync(`${folder}/new.json`, typeof v === 'string' ? v : JSON.stringify(v)), read = () => readRecipes(pathToFileURL(`${folder}/`));
  write({ ...good, name: 'newbrand' }); assert.equal(read()[0].name, 'newbrand');
  for (const [change, why] of [[{ refund: undefined }, /"refund" is missing/], [{ url: { live: 'http://x.test' } }, /https/], [{ cancel: {} }, /"get" or "post"/], [{ check: { get: '/x' } }, /"check" needs/], [{ start: [{ post: '/x' }] }, /must keep/]]) { write({ ...good, ...change }); assert.throws(read, why); }
  write('{oops'); assert.throws(read, /new.json cannot be read/); assert.ok(config.integrations.dojo.url.startsWith('https://'));
});
