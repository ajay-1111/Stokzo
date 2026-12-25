// Tells other systems when something happens, such as a stock database or accounts package.
import { createHmac } from 'node:crypto';
import { Registry } from '../shared/Registry.js';
import { SafeHttp } from '../shared/SafeHttp.js';

/** Everything that can be sent. None of it contains anything about a person. */
export const EVENTS = { 'sale.made': 'A sale is made', 'sale.refunded': 'A refund is made', 'stock.changed': 'Stock is delivered, counted or written off', 'product.saved': 'A product or price changes', 'day.closed': 'A drawer is counted' };

/** Send nothing. */
const none = { name: 'none', title: 'Do not send events', about: 'Nothing leaves the app.', fields: [],
  /** Does nothing. */
  async send() {} };

/** Send a signed message to one address for each event. It is sent again later if the other side is down. */
const webhook = { name: 'webhook', title: 'Send to a web address', about: 'Each event is signed and sent as JSON. Use it to keep a stock database, accounts package or your own system up to date.',
  fields: [{ name: 'url', label: 'Address', type: 'url', pattern: '^https://', hint: 'The address must start with https://' }, { name: 'secret', label: 'Shared secret', type: 'password', secret: true, pattern: '^.{16,}$', hint: 'The secret needs at least 16 characters' }, ...Object.entries(EVENTS).map(([name, label]) => ({ name, label, type: 'checkbox' }))],
  /** Deliver one event. The id lets the other side ignore a repeat. */
  async send({ id, event, data }, o) {
    const at = String(Math.floor(Date.now() / 1000)), body = JSON.stringify({ id, event, data });
    const r = await SafeHttp.request(o.url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Stokzo-Time': at, 'X-Stokzo-Signature': createHmac('sha256', o.secret).update(`${at}.${body}`).digest('hex') } });
    if (r.status < 200 || r.status > 299) throw new Error(`The other system answered ${r.status}`);
  },
  /** Send a practice event. */
  async test(o) { await this.send({ id: 'test', event: 'test', data: { hello: 'from Stokzo' } }, o); } };

/** Every way of sending events. */
export const events = new Registry('Event sender', ['send']);
for (const p of [none, webhook]) events.register(p);
