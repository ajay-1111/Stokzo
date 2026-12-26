// Taking the monthly payment from shops, through a payment company's own page. Card and bank details never reach Stokzo.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../shared/Config.js';
import { Registry } from '../shared/Registry.js';

const S = config.plans.stripe;
/** Turn { a: { b: 1 } } into a[b]=1, which is how Stripe wants it. */
function form(o, out = new URLSearchParams(), at = '') { for (const [k, v] of Object.entries(o)) { const name = at ? `${at}[${k}]` : k; if (v == null) continue; if (typeof v === 'object') form(v, out, name); else out.append(name, String(v)); } return out; }
/** Ask Stripe something. */
async function askStripe(o, method, path, data, once) {
  if (!o.key) throw new Error('STRIPE_KEY is not set'); const r = await (o.http ?? fetch)(`${S.url}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { Authorization: `Bearer ${o.key}`, 'Stripe-Version': S.version, ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(once ? { 'Idempotency-Key': once } : {}) }, ...(data ? { body: form(data).toString() } : {}) });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error?.message ?? `Stripe answered ${r.status}`); return j;
}
/** What Stripe's words mean here. */
const STANDING = { trialing: 'trial', active: 'paying', past_due: 'late', unpaid: 'late', incomplete: 'late', paused: 'late', canceled: 'leaving', incomplete_expired: 'leaving' };
/** Nobody is charged. */
const none = { name: 'none', title: 'Not switched on', about: 'Plans are only a record.', fields: [], /** Nothing to open. */ async begin() { throw new Error('Payments are not switched on'); }, /** Nothing to open. */ async manage() { throw new Error('Payments are not switched on'); }, /** Nothing to read. */ async read() { return null; }, /** Nothing to change. */ async resize() {}, /** Nothing ever comes. */ event() { return null; } };
/** Cards and Direct Debit through Stripe. */
const stripe = { name: 'stripe', title: 'Stripe', about: 'Card and Bacs Direct Debit, on Stripe’s own page.', fields: [],
  /** Open a page where the owner agrees to pay. */
  async begin(o, { org, plan, shops, email, customer, trialDays, back, once }) { const r = await askStripe(o, 'POST', '/checkout/sessions', { mode: 'subscription', client_reference_id: org, ...(customer ? { customer } : { customer_email: email }), line_items: { 0: { quantity: shops, price_data: { currency: 'gbp', unit_amount: plan.pence, tax_behavior: 'exclusive', recurring: { interval: 'month' }, product_data: { name: `${config.app.title}: ${plan.name}` } } } }, subscription_data: { metadata: { org, plan: plan.key }, ...(trialDays > 0 ? { trial_period_days: trialDays } : {}) }, success_url: `${back}/?paid=yes`, cancel_url: `${back}/?paid=no` }, once); return r.url; },
  /** Open a page where the owner changes their card, sees invoices or cancels. */
  async manage(o, { customer, back }) { return (await askStripe(o, 'POST', '/billing_portal/sessions', { customer, return_url: `${back}/?paid=back` })).url; },
  /** Change how many shops are paid for. */
  async resize(o, { ref, shops }) { const s = await askStripe(o, 'GET', `/subscriptions/${encodeURIComponent(ref)}`); await askStripe(o, 'POST', `/subscriptions/${encodeURIComponent(ref)}`, { items: { 0: { id: s.items.data[0].id, quantity: shops } }, proration_behavior: 'create_prorations' }); },
  /** How one subscription stands now. The message that brought us here is never trusted for this. */
  async read(o, ref) { const s = await askStripe(o, 'GET', `/subscriptions/${encodeURIComponent(ref)}`), i = s.items?.data?.[0], day = t => (t ? new Date(t * 1000).toISOString().slice(0, 10) : null); return { org: Number(s.metadata?.org) || null, plan: s.metadata?.plan ?? null, ref: s.id, customer: typeof s.customer === 'string' ? s.customer : s.customer?.id, state: s.status, standing: STANDING[s.status] ?? 'late', shops: i?.quantity ?? 1, pence: (i?.price?.unit_amount ?? 0) * (i?.quantity ?? 1), renewsOn: day(i?.current_period_end ?? s.current_period_end), endsOn: day(s.cancel_at ?? s.canceled_at ?? (s.cancel_at_period_end ? i?.current_period_end : null)) }; },
  /** Check that a message really is from Stripe and is recent. Returns the subscription it is about, or null. Throws when the signature is wrong. */
  event(o, raw, header) {
    const parts = String(header ?? '').split(',').map(p => p.split('=')), t = Number(parts.find(p => p[0] === 't')?.[1]), want = Buffer.from(createHmac('sha256', o.hookSecret || 'not set').update(`${t}.${raw}`).digest('hex')); if (!o.hookSecret || !parts.some(([k, v]) => k === 'v1' && v?.length === want.length && timingSafeEqual(Buffer.from(v), want)) || Math.abs(Date.now() / 1000 - t) > S.toleranceSeconds) throw new Error('That message is not signed by Stripe');
    const e = JSON.parse(raw), x = e.data?.object ?? {}; return x.object === 'subscription' ? x.id : x.subscription ?? x.parent?.subscription_details?.subscription ?? null;
  } };
/** Every way to take the monthly payment. */
export const billing = new Registry('Billing', ['begin', 'manage', 'read', 'resize', 'event']); for (const p of [none, stripe]) billing.register(p);
