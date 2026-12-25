// Dojo card machines, driven from the server through Dojo's own API ("Pay at Counter"). Written from https://docs.dojo.tech
import { config } from '../shared/Config.js';
import { wait } from '../shared/Clock.js';
import { AppError, fail } from '../shared/errors.js';

/** A card session that will never change again without having taken money. */
const OVER = ['Declined', 'Canceled', 'SignatureVerificationRejected'];

/** Dojo card machines. */
export const dojo = {
  name: 'dojo', title: 'Dojo card machine', about: 'The amount goes to your Dojo machine by itself. Turn on "Pay at counter" on the machine first, under Settings, Integrated payments.', linked: true,
  fields: [{ name: 'key', label: 'Dojo key', type: 'password', secret: true, pattern: '^sk_(sandbox|prod)_[A-Za-z0-9_-]{8,}$', hint: 'That does not look like a Dojo key. It starts with sk_prod_ or sk_sandbox_' }, { name: 'terminalId', label: 'Card machine', type: 'choice', optional: true }],
  /** Check the key by asking Dojo for its machines, then let the owner pick one. */
  async setup(o) {
    const live = o.key.startsWith('sk_prod_'), { softwareHouseId } = config.integrations.dojo;
    if (live && !softwareHouseId) fail('dojo', 'Dojo has not approved this copy of the app for real payments yet. Use a sk_sandbox_ key to practise, or a separate card machine.', 409);
    let all; try { all = await this.call(o, 'GET', '/terminals'); }
    catch (e) { fail('dojo', [401, 403].includes(e.http) ? 'Dojo did not accept that key' : 'Dojo could not be reached. Try again.', 409); }
    if (!o.terminalId) return { choose: { field: 'terminalId', options: all.map(t => ({ id: t.id, name: `Machine ${t.properties?.tid ?? t.id}`, online: t.status !== 'Offline' })) } };
    const t = all.find(x => x.id === o.terminalId) ?? fail('invalid', 'That card machine is not on this Dojo account');
    return { live, label: `Machine ${t.properties?.tid ?? t.id}` };
  },
  /** One request to Dojo. A lost connection is marked, because the money may still have moved. */
  async call({ key, http = fetch }, method, path, data, idempotency) {
    const c = config.integrations.dojo, practice = key.startsWith('sk_sandbox_'); let r;
    try {
      r = await http(c.url + path, { method, signal: AbortSignal.timeout(config.integrations.timeoutMs), body: data && JSON.stringify(data), headers: { Authorization: `Basic ${key}`, version: c.version, 'Content-Type': 'application/json', Accept: 'application/json',
        'software-house-id': practice ? c.practiceSoftwareHouseId : c.softwareHouseId, ...(practice || c.resellerId ? { 'reseller-id': practice ? c.practiceResellerId : c.resellerId } : {}), ...(idempotency ? { idempotencyKey: idempotency } : {}) } });
    } catch { throw Object.assign(new Error('Dojo could not be reached'), { unreachable: true }); }
    const j = await r.json().catch(() => ({})); if (r.ok) return j;
    throw Object.assign(new Error(j.detail ?? j.title ?? 'Dojo refused the request'), { http: r.status, unreachable: r.status >= 500 });
  },
  /** We keep two Dojo numbers for each payment: the payment itself, and the session on the machine. */
  parts: o => { const [payment, session] = (o.ref ?? '').split(' '); return { payment, session }; },
  /** Remember them. */
  async remember(o, payment, session) { o.ref = [payment, session].filter(Boolean).join(' '); await o.saveRef(o.ref); },
  /** Dojo's payment status in our three words. */
  verdict: p => (['Captured', 'Refunded'].includes(p.status) ? 'approved' : ['Canceled', 'Reversed'].includes(p.status) ? 'declined' : 'unknown'),
  /** What Dojo says about the payment now. No answer is never called declined. */
  async lookup(o) {
    const { payment, session } = this.parts(o); if (!payment) return { status: 'unknown' };
    try {
      const status = this.verdict(await this.call(o, 'GET', `/payment-intents/${payment}`)); if (status !== 'unknown' || !session) return { status };
      const s = await this.call(o, 'GET', `/terminal-sessions/${session}`);
      return s.status === 'SignatureVerificationRequired' ? this.signature() : OVER.includes(s.status) ? this.close(o, s.status) : { status };
    } catch { return { status: 'unknown' }; }
  },
  /** The till shows this question to whoever is serving. */
  signature: () => ({ status: 'unknown', ask: 'signature', message: 'Compare the signature on the slip with the one on the card.' }),
  /** Close a payment so it can never be charged later, then ask Dojo how it ended. */
  async close(o, session) {
    const { payment } = this.parts(o); if (!payment) return { status: 'declined' };
    await this.call(o, 'DELETE', `/payment-intents/${payment}`).catch(() => {});
    try { const status = this.verdict(await this.call(o, 'GET', `/payment-intents/${payment}`)); return { status: status === 'unknown' && OVER.includes(session) ? 'declined' : status }; } catch { return { status: 'unknown' }; }
  },
  /** Ask the machine for a card and wait for the answer. */
  async take(o) {
    let payment;
    // Nothing can be charged until the machine is given the payment, so a failure here is safe to call declined.
    try { payment = (await this.call(o, 'POST', '/payment-intents', { amount: { value: o.amount, currencyCode: config.app.currency }, reference: o.id, captureMode: 'Auto' })).id; if (!payment) throw new Error('no payment'); }
    catch { return { status: 'declined', message: 'Dojo could not start this payment. Nothing was taken. Try again, take cash or use another machine.' }; }
    await this.remember(o, payment);
    try { await this.remember(o, payment, (await this.call(o, 'POST', '/terminal-sessions', { terminalId: o.terminalId, details: { sessionType: 'Sale', sale: { paymentIntentId: payment } } })).id); }
    catch (e) {
      if (e.unreachable) return { status: 'unknown' }; // the machine may be asking for a card
      return { ...await this.close(o), message: [404, 409].includes(e.http) ? 'The card machine is switched off or busy. Check it, then try again.' : 'The card machine could not start this payment.' };
    }
    return this.watch(o);
  },
  /** Watch the machine until it finishes, needs a signature, or takes too long. */
  async watch(o) {
    const { session } = this.parts(o);
    for (const end = Date.now() + (o.waitMs ?? 75000); Date.now() < end; await wait(o.pollMs ?? 1000)) {
      try {
        const s = await this.call(o, 'GET', `/terminal-sessions/${session}`);
        if (s.status === 'Captured') return { status: 'approved' };
        if (s.status === 'SignatureVerificationRequired') return this.signature();
        if (s.status === 'Expired') return this.close(o); // the machine may have been cut off, so only Dojo's word on the payment counts
        if (OVER.includes(s.status)) return { ...await this.close(o, s.status), message: s.status === 'Canceled' ? 'The payment was cancelled.' : s.status === 'Declined' ? 'Card declined. Try another card or take cash.' : 'The signature did not match, so nothing was taken.' };
      } catch { /* a dropped check is not a declined card */ }
    }
    return { status: 'unknown' };
  },
  /** Say whether the signature matches, then carry on watching. Dojo accepts it by itself after about 80 seconds. */
  async sign(o, accepted) {
    const { session } = this.parts(o); if (!session) return { status: 'unknown' };
    try { await this.call(o, 'PUT', `/terminal-sessions/${session}/signature`, { accepted }); } catch (e) { if (e.unreachable) return { status: 'unknown' }; }
    return this.watch(o);
  },
  /** Stop a payment that has not finished. Dojo refuses once a card has been presented, and then the payment stays unclear until it ends. */
  async cancel(o) {
    const l = await this.lookup(o), { session } = this.parts(o); if (l.status !== 'unknown' || !o.ref) return l;
    if (session) {
      try { await this.call(o, 'PUT', `/terminal-sessions/${session}/cancel`); } catch (e) { return { status: 'unknown', message: e.http === 422 ? 'The customer has already used their card. Wait for the machine to finish.' : undefined }; }
      const s = await this.watch({ ...o, waitMs: Math.min(o.waitMs ?? 8000, 8000) }); return s.status === 'unknown' ? this.lookup(o) : s;
    }
    return this.close(o);
  },
  /** Send money back. Repeating it never refunds twice. */
  async refund(o) {
    try { return { ref: (await this.call(o, 'POST', `/payment-intents/${this.parts(o).payment}/refunds`, { amount: o.amount, refundReason: 'Returned in shop' }, `refund-${o.id}`)).refundId }; }
    catch (e) { throw new AppError(409, 'card_refund', e.unreachable ? 'Dojo did not answer. Press Refund again: it will not refund twice.' : `Dojo refused the refund: ${e.message}`); }
  },
};
