// Card machine providers. To add one, write an object with take, lookup, cancel and refund, and list it in `providers`.
//   take    starts a payment. Calling it twice with one id must never charge twice.
//   status  is 'approved', 'declined' or 'unknown'. If in doubt it is 'unknown', never 'declined'.
import { AppError, fail } from './core.js';
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Any card machine, from any company. Staff type the amount into it. */
const separate = {
  async take() { fail('card_unlinked', 'No linked card machine is set up. Use the separate machine.', 409); },
  async lookup() { return { status: 'unknown' }; }, async cancel() { return { status: 'declined' }; },
  async refund() { fail('card_unlinked', 'Refund this on the card machine', 409); },
};
/** Practice only. No money moves. */
const simulator = {
  async take({ amount }) {
    if (amount % 100 === 13) return { status: 'declined', message: 'Practice decline' };
    if (amount % 100 === 17) return { status: 'unknown' };
    return { status: 'approved' };
  },
  async lookup() { return { status: 'approved' }; }, async cancel() { return { status: 'declined' }; }, async refund() { return { ref: 'practice' }; },
};

/** Stripe smart readers (S700, S710, WisePOS E and others), driven from the server. */
export const stripe = {
  async call({ key, http = fetch }, method, path, form, idempotency) {
    let r;
    try {
      r = await http('https://api.stripe.com/v1' + path, { method, signal: AbortSignal.timeout(15000), body: form && new URLSearchParams(form),
        headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2025-06-30.basil', ...(idempotency ? { 'Idempotency-Key': idempotency } : {}) } });
    } catch { throw Object.assign(new Error('Stripe could not be reached'), { unreachable: true }); }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    throw Object.assign(new Error(j.error?.message ?? 'Stripe refused the request'), { stripe: j.error?.code ?? j.error?.type, http: r.status, unreachable: r.status >= 500 });
  },
  async readers(o) {
    try { const r = await this.call(o, 'GET', '/terminal/readers?limit=100'); return r.data.map(x => ({ id: x.id, name: x.label || x.serial_number || x.id, online: x.status === 'online' })); }
    catch (e) { fail('stripe', e.http === 401 ? 'Stripe did not accept that key' : e.http === 403 ? 'That key is not allowed to see card machines. Give it Terminal, PaymentIntents and Refunds permission.' : 'Stripe could not be reached. Try again.', 409); }
  },
  /** The same payment id always leads to the same Stripe payment, even after a crash. */
  async intent(o) {
    if (o.ref) return this.call(o, 'GET', `/payment_intents/${o.ref}`);
    const pi = await this.call(o, 'POST', '/payment_intents', { amount: String(o.amount), currency: 'gbp', 'payment_method_types[]': 'card_present', capture_method: 'automatic', 'metadata[till_payment]': o.id }, `pay-${o.id}`);
    o.saveRef(pi.id); o.ref = pi.id;
    return pi;
  },
  verdict: pi => (pi.status === 'succeeded' ? 'approved' : pi.status === 'canceled' ? 'declined' : 'unknown'),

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
  async lookup(o) { try { return { status: this.verdict(await this.intent(o)) }; } catch { return { status: 'unknown' }; } },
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
  async refund(o) {
    try { return { ref: (await this.call(o, 'POST', '/refunds', { payment_intent: o.ref, amount: String(o.amount) }, `refund-${o.id}`)).id }; }
    catch (e) { throw new AppError(409, 'card_refund', e.unreachable ? 'Stripe did not answer. Press Refund again: it will not refund twice.' : `Stripe refused the refund: ${e.message}`); }
  },
};

export const providers = { separate, simulator, stripe };
