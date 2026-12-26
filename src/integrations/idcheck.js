// Digital proof of age. The law lets a shop accept one only when a registered service checks it, so there is no way here to accept one by eye.
import { Registry } from '../shared/Registry.js';
import { SafeHttp } from '../shared/SafeHttp.js';

/** Cards and passports only. */
const cards = { name: 'none', title: 'Cards and passports only', about: 'Staff look at a passport, driving licence or PASS card.', fields: [], /** Nothing to start. */ async start() { throw new Error('No digital ID service is connected'); }, /** Nothing to ask. */ async look() { return 'failed'; } };
/** Any registered service, through a small address it gives the shop. docs/integrations.md has the format. */
const service = { name: 'service', title: 'Registered digital ID service', about: 'For Yoti, Post Office EasyID, Luciditi or another service on the government’s register. You need your own agreement with them. They, or whoever installs it, give you an address in the format in our guide.', fields: [{ name: 'url', label: 'Address', type: 'url', pattern: '^https://', hint: 'The address must start with https://' }, { name: 'key', label: 'Key', type: 'password', secret: true }],
  /** Begin one check. The customer scans the link with their own phone. */
  async start(o, { id, age }) { const r = await SafeHttp.json(`${o.url.replace(/\/$/, '')}/checks`, { method: 'POST', headers: { Authorization: `Bearer ${o.key}` }, data: { id, age } }); if (typeof r?.link !== 'string' || r.link.length > 200 || !r.id) throw new Error('The service did not send a link'); return { remote: String(r.id).slice(0, 200), link: r.link }; },
  /** Ask how it went: waiting, passed or failed. Only a clear yes counts. */
  async look(o, remote, age) { const r = await SafeHttp.json(`${o.url.replace(/\/$/, '')}/checks/${encodeURIComponent(remote)}`, { headers: { Authorization: `Bearer ${o.key}` } }); return r?.status === 'done' ? (r.old_enough === true && r.age === age ? 'passed' : 'failed') : 'waiting'; } };
/** Every way to check an age. */
export const idcheck = new Registry('Age check', ['start', 'look']); for (const p of [cards, service]) idcheck.register(p);
