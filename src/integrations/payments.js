// Card machines. To add one, write an object like these and register it below, or load it with PLUGINS.
//   take    starts a payment. Calling it twice with one id must never charge twice.
//   status  is 'approved', 'declined' or 'unknown'. If in doubt it is 'unknown', never 'declined'.
//   setup   checks the details before they are saved, and returns { live, label } or { choose } to ask one more question.
import { createHmac } from 'node:crypto';
import { AppError, fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { wait } from '../shared/Clock.js';
import { dojo } from './dojo.js';
import { readRecipes } from './recipe.js';
import { Registry } from '../shared/Registry.js';
import { SafeHttp } from '../shared/SafeHttp.js';


/** Any card machine, from any company. Staff type the amount into it. */
const separate = {
  name: 'separate', title: 'Separate card machine', about: 'Works with any machine from any company. Staff type the amount into it, then press Approved.', linked: false, fields: [],
  /** Nothing to check. */
  async setup() { return { live: true }; },
  /** This machine is not linked, so the till cannot start it. */
  async take() { fail('card_unlinked', 'No linked card machine is set up. Use the separate machine.', 409); },
  /** Only staff can see the result. */
  async lookup() { return { status: 'unknown' }; },
  /** Nothing was started, so nothing was taken. */
  async cancel() { return { status: 'declined' }; },
  /** Refunds are made on the machine itself. */
  async refund() { fail('card_unlinked', 'Refund this on the card machine', 409); },
};

/** Practice only. No money moves. Amounts ending in 13p are declined and 17p are unclear, so staff can rehearse both. */
const simulator = {
  name: 'simulator', title: 'Practice machine', about: 'For training. No money moves.', linked: true, fields: [],
  /** Always ready, never live. */
  async setup() { return { live: false }; },
  /** Pretend to take a card. */
  async take({ amount }) {
    if (amount % 100 === 13) return { status: 'declined', message: 'Practice decline' };
    return { status: amount % 100 === 17 ? 'unknown' : 'approved' };
  },
  /** An unclear practice payment turns out to be approved. */
  async lookup() { return { status: 'approved' }; },
  /** Stop a practice payment. */
  async cancel() { return { status: 'declined' }; },
  /** Pretend to send money back. */
  async refund() { return { ref: 'practice' }; },
};

/**
 * Any other payment company, through a small web service that you or they run. See docs/integrations.md for the exact messages.
 * Every request is signed, so the service can check it came from this shop.
 */
const gateway = {
  name: 'gateway', title: 'Another payment company', about: 'Connect any other company through a small bridge service. Your developer gives you the address and secret.', linked: true,
  fields: [{ name: 'url', label: 'Bridge address', type: 'url', pattern: '^https://', hint: 'The address must start with https://' }, { name: 'secret', label: 'Shared secret', type: 'password', secret: true, pattern: '^.{16,}$', hint: 'The secret needs at least 16 characters' }, { name: 'live', label: 'This takes real payments', type: 'checkbox' }],
  /** One signed request to the bridge. */
  async call(o, method, path, data = {}) {
    const at = String(Math.floor(Date.now() / 1000)), body = JSON.stringify(data), sign = createHmac('sha256', o.secret).update(`${at}.${method}.${path}.${method === 'GET' ? '' : body}`).digest('hex');
    return SafeHttp.json(o.url.replace(/\/$/, '') + path, { method, headers: { 'X-Stokzo-Time': at, 'X-Stokzo-Signature': sign }, data: method === 'GET' ? null : data });
  },
  /** Accept only our three words. Anything else is unclear. */
  verdict: r => ({ status: ['approved', 'declined'].includes(r?.status) ? r.status : 'unknown', message: typeof r?.message === 'string' ? r.message.slice(0, 200) : undefined }),
  /** Check that the bridge answers. */
  async setup(o) { try { await this.call(o, 'GET', '/health'); } catch (e) { fail('gateway', `The bridge did not answer: ${e.message}`, 409); } return { live: o.live === true, label: new URL(o.url).hostname }; },
  /** Start a payment. The bridge must treat a repeated id as the same payment. */
  async take(o) { const r = await this.call(o, 'POST', '/payments', { id: o.id, amount: o.amount, currency: config.app.currency }); if (r?.ref) await o.saveRef(String(r.ref).slice(0, 200)); return this.verdict(r); },
  /** Ask what happened. */
  async lookup(o) { try { return this.verdict(await this.call(o, 'GET', `/payments/${o.id}`)); } catch { return { status: 'unknown' }; } },
  /** Stop a payment. Only a clear answer counts. */
  async cancel(o) { try { return this.verdict(await this.call(o, 'POST', `/payments/${o.id}/cancel`)); } catch { return { status: 'unknown' }; } },
  /** Send money back. */
  async refund(o) { try { const r = await this.call(o, 'POST', '/refunds', { id: o.id, payment: o.ref, amount: o.amount }); if (r?.status !== 'approved') throw new Error(r?.message ?? 'it was refused'); return { ref: String(r.ref ?? o.id) }; } catch (e) { throw new AppError(409, 'card_refund', `The refund was not confirmed: ${e.message}`); } },
};

/** Stripe smart readers (S700, S710, WisePOS E and others), driven from the server. */
const stripe = {
  name: 'stripe', title: 'Stripe card reader', about: 'The amount goes to the reader by itself. Works with Stripe Reader S700, S710, WisePOS E and others driven from the internet.', linked: true,
  fields: [{ name: 'key', label: 'Stripe key', type: 'password', secret: true, pattern: '^(sk|rk)_(test|live)_[A-Za-z0-9]+$', hint: 'That does not look like a Stripe key. It starts with rk_ or sk_' }, { name: 'readerId', label: 'Card reader', type: 'choice', optional: true }],
  /** Check the key by asking Stripe for its readers, then let the owner pick one. */
  async setup(o) {
    const readers = await this.readers(o);
    if (!o.readerId) return { choose: { field: 'readerId', options: readers.map(r => ({ id: r.id, name: r.name, online: r.online })) } };
    const r = readers.find(x => x.id === o.readerId) ?? fail('invalid', 'That card machine is not on this Stripe account');
    return { live: o.key.includes('_live_'), label: r.name };
  },
  /** One request to Stripe. A lost connection is marked, because the money may still have moved. */
  async call({ key, http = fetch }, method, path, form, idempotency) {
    let r;
    try {
      r = await http('https://api.stripe.com/v1' + path, { method, signal: AbortSignal.timeout(config.integrations.timeoutMs), body: form && new URLSearchParams(form),
        headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2025-06-30.basil', ...(idempotency ? { 'Idempotency-Key': idempotency } : {}) } });
    } catch { throw Object.assign(new Error('Stripe could not be reached'), { unreachable: true }); }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    throw Object.assign(new Error(j.error?.message ?? 'Stripe refused the request'), { stripe: j.error?.code ?? j.error?.type, http: r.status, unreachable: r.status >= 500 });
  },
  /** The readers on this Stripe account. */
  async readers(o) {
    try { const r = await this.call(o, 'GET', '/terminal/readers?limit=100'); return r.data.map(x => ({ id: x.id, name: x.label || x.serial_number || x.id, online: x.status === 'online' })); }
    catch (e) { fail('stripe', e.http === 401 ? 'Stripe did not accept that key' : e.http === 403 ? 'That key is not allowed to see card machines. Give it Terminal, PaymentIntents and Refunds permission.' : 'Stripe could not be reached. Try again.', 409); }
  },
  /** The same payment id always leads to the same Stripe payment, even after a crash. */
  async intent(o) {
    if (o.ref) return this.call(o, 'GET', `/payment_intents/${o.ref}`);
    const pi = await this.call(o, 'POST', '/payment_intents', { amount: String(o.amount), currency: config.app.currency.toLowerCase(), 'payment_method_types[]': 'card_present', capture_method: 'automatic', 'metadata[till_payment]': o.id }, `pay-${o.id}`);
    await o.saveRef(pi.id); o.ref = pi.id;
    return pi;
  },
  /** Stripe's status in our three words. */
  verdict: pi => (pi.status === 'succeeded' ? 'approved' : pi.status === 'canceled' ? 'declined' : 'unknown'),

  /** Ask the reader for a card and wait for the answer. */
  async take(o) {
    try { await this.intent(o); }
    catch (e) { return e.unreachable ? { status: 'unknown' } : { status: 'declined', message: 'Stripe refused this payment. Take cash or use another machine.' }; }
    try { await this.call(o, 'POST', `/terminal/readers/${o.readerId}/process_payment_intent`, { payment_intent: o.ref, 'process_config[enable_customer_cancellation]': 'true' }); }
    catch (e) {
      // A timeout can be a false alarm: the machine may still be asking for a card, so keep watching.
      if (!e.unreachable && e.stripe !== 'terminal_reader_timeout') {
        const c = await this.closeIntent(o);
        return { ...c, message: { terminal_reader_offline: 'The card machine is offline. Check its power and Wi-Fi.', terminal_reader_busy: 'The card machine is busy. Finish what it is showing, then try again.' }[e.stripe] ?? 'The card machine could not start this payment.' };
      }
    }
    for (const end = Date.now() + (o.waitMs ?? 75000); Date.now() < end; await wait(o.pollMs ?? 1200)) {
      try {
        const pi = await this.intent(o); if (this.verdict(pi) !== 'unknown') return { status: this.verdict(pi) };
        const { action } = await this.call(o, 'GET', `/terminal/readers/${o.readerId}`);
        if (action?.process_payment_intent?.payment_intent === o.ref && action.status === 'failed' && action.failure_code !== 'connection_error') {
          const c = await this.closeIntent(o);
          return { ...c, message: action.failure_code === 'customer_canceled' ? 'The customer cancelled.' : 'Card declined. Try another card or take cash.' };
        }
      } catch { /* a dropped check is not a declined card */ }
    }
    return { status: 'unknown' };
  },
  /** Close a payment so it can never be charged later. Only Stripe confirming this counts as declined. */
  async closeIntent(o) {
    try { return { status: this.verdict(await this.call(o, 'POST', `/payment_intents/${o.ref}/cancel`)) }; }
    catch { try { return { status: this.verdict(await this.intent(o)) }; } catch { return { status: 'unknown' }; } }
  },
  /** Ask Stripe what happened. */
  async lookup(o) { try { return { status: this.verdict(await this.intent(o)) }; } catch { return { status: 'unknown' }; } },
  /** Stop a payment that has not finished. */
  async cancel(o) {
    const l = await this.lookup(o);
    if (l.status !== 'unknown' || !o.ref) return l;
    // Refused while the bank is deciding; then the payment stays 'unknown' and staff check again.
    try {
      const r = await this.call(o, 'GET', `/terminal/readers/${o.readerId}`);
      if (r.action?.process_payment_intent?.payment_intent === o.ref && r.action.status === 'in_progress') await this.call(o, 'POST', `/terminal/readers/${o.readerId}/cancel_action`);
    } catch (e) { if (e.stripe === 'terminal_reader_busy') return { status: 'unknown', message: 'The bank is still deciding. Wait a few seconds.' }; }
    return this.closeIntent(o);
  },
  /** Send money back. Repeating it never refunds twice. */
  async refund(o) {
    try { return { ref: (await this.call(o, 'POST', '/refunds', { payment_intent: o.ref, amount: String(o.amount) }, `refund-${o.id}`)).id }; }
    catch (e) { throw new AppError(409, 'card_refund', e.unreachable ? 'Stripe did not answer. Press Refund again: it will not refund twice.' : `Stripe refused the refund: ${e.message}`); }
  },
};

/** Every card machine the app knows. */
export const payments = new Registry('Card machine', ['setup', 'take', 'lookup', 'cancel', 'refund']);
for (const p of [separate, simulator, dojo, ...readRecipes(), stripe, gateway]) payments.register(p);
