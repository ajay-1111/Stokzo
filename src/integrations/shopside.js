// Text messages for calls for help, and electronic shelf labels.
import { config } from '../shared/Config.js';
import { Registry } from '../shared/Registry.js';
import { SafeHttp } from '../shared/SafeHttp.js';
import { gbp } from '../shared/Money.js';

/** Emails only. */
const emailOnly = { name: 'none', title: 'Email only', about: 'A call for help goes to owners and managers by email.', fields: [], /** The email has already gone. */ async alert() {} };
/** Text messages through Twilio. */
const twilio = { name: 'twilio', title: 'Text message (Twilio)', about: 'Also sends a text message to one phone. You need an account at twilio.com, and each message costs a few pence.', fields: [{ name: 'account', label: 'Account SID', pattern: '^AC[0-9a-f]{32}$', hint: 'It starts with AC' }, { name: 'token', label: 'Auth token', type: 'password', secret: true }, { name: 'from', label: 'Twilio number', pattern: '^\\+\\d{8,15}$', hint: 'Write it like +447700900123' }, { name: 'to', label: 'Phone to text', pattern: '^\\+\\d{8,15}$', hint: 'Write it like +447700900123' }],
  /** Send one text. */
  async alert(words, o) { const r = await (o.http ?? fetch)(`https://api.twilio.com/2010-04-01/Accounts/${o.account}/Messages.json`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { Authorization: `Basic ${Buffer.from(`${o.account}:${o.token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ From: o.from, To: o.to, Body: words }).toString() }); if (!r.ok) throw new Error(`Twilio answered ${r.status}`); },
  /** Send a practice text. */
  async test(o) { await this.alert('This is a test from Stokzo. If this were real, somebody would need help.', o); } };
/** Every way to alert somebody. */
export const alerts = new Registry('Alert', ['alert']); for (const p of [emailOnly, twilio]) alerts.register(p);

/** Paper labels only. */
const paper = { name: 'none', title: 'Paper labels', about: 'Print labels from Edit everything.', fields: [], /** Nothing to update. */ async show() {} };
/** Any label system that can be told a price over the web. Brands differ, so the owner pastes the words their system expects. */
const labels = { name: 'web', title: 'Electronic shelf labels', about: 'Tells your label system each new price straight away. Your label supplier gives you the address, the key and the format.', fields: [{ name: 'url', label: 'Address', type: 'url', pattern: '^https://', hint: 'The address must start with https://' }, { name: 'header', label: 'Name of the key header', optional: true, pattern: '^[A-Za-z-]{3,40}$', hint: 'Such as Authorization' }, { name: 'key', label: 'Key', type: 'password', secret: true, optional: true }, { name: 'format', label: 'What to send. {code}, {name}, {price}, {pence}, {unit} and {offer} are filled in', max: 1000, optional: true }],
  /** Send one product's new price. */
  async show(p, o) {
    const v = { code: p.codes[0] ?? String(p.id), name: p.name, price: gbp(p.price), pence: p.price, unit: p.soldBy === 'weight' ? 'a kg' : 'each', offer: p.offerQty ? `${p.offerQty} for ${gbp(p.offerPrice)}` : '' }, safe = s => JSON.stringify(String(s)).slice(1, -1), body = o.format ? o.format.replace(/\{(\w+)\}/g, (_, k) => safe(v[k] ?? '')) : JSON.stringify({ id: p.id, ...v });
    const r = await SafeHttp.request(o.url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...(o.header && o.key ? { [o.header]: o.key } : {}) } }); if (r.status < 200 || r.status > 299) throw new Error(`The label system answered ${r.status}`);
  },
  /** Send a practice price. */
  async test(o) { await this.show({ id: 0, name: 'Stokzo test', price: 123, codes: ['00000000'], soldBy: 'each' }, o); } };
/** Every kind of shelf label. */
export const shelf = new Registry('Shelf label', ['show']); for (const p of [paper, labels]) shelf.register(p);
