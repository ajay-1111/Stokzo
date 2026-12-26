// Delivery apps such as Uber Eats. Each file in config/delivery-apps describes one: how it proves a message is real, where the order is inside it, and how to answer.
// Written from each company's published documents. Test orders from the company are needed before real use.
import { readFileSync, readdirSync } from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { Registry } from '../shared/Registry.js';
import { pick } from './recipe.js';

const DIR = new URL('../../config/delivery-apps/', import.meta.url);
/** The first of several places in an answer that holds something. */
const first = (o, paths) => { for (const p of paths ?? []) { const v = pick(o, p); if (v != null && v !== '') return v; } return null; };
/** Two texts are the same, without saying how much of them matched. */
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
/** Put values into a small text or object. */
const put = (t, v) => (typeof t === 'string' ? t.replace(/\{([\w-]+)\}/g, (_, k) => v[k] ?? '') : Object.fromEntries(Object.entries(t).map(([k, x]) => [k, put(x, v)])));
/** A whole number of pence or items. */
const whole = v => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);

/** Turn one settings file into a plug-in. */
function fromFile(r) {
  /** Sign in to the company, for those that need it. */
  const token = async o => { if (!r.token) return null; const a = await (o.http ?? fetch)(r.token.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: o.client, client_secret: o.secret, ...(r.token.scope ? { scope: r.token.scope } : {}) }).toString() }), j = await a.json().catch(() => ({})); return j.access_token ?? fail('delivery', `${r.title} did not accept those details`, 409); };
  return { name: r.name, title: r.title, about: r.about, fields: r.fields,
    /** Check the details with the company before switching it on. */
    async setup(o) { await token(o); return { live: true, label: '' }; },
    /** Is this message really from them? */
    real(headers, body, o) { const got = String(headers[r.sign.header] ?? ''); return r.sign.equals ? same(got, o.secret) || same(got, `Bearer ${o.secret}`) : r.sign.of.some(t => same(got.toLowerCase(), createHmac('sha256', o[r.sign.secret ?? 'secret']).update(put(t, { ...headers, body })).digest('hex'))); },
    /** Read a message: { kind: 'new', order }, { kind: 'gone', remote } or { kind: 'other' }. */
    async read(message, o) {
      const event = r.event ? pick(message, r.event) : '*', remote = String(pick(message, r.id) ?? ''), dropped = r.goneWhen && r.goneWhen.is.includes(String(pick(message, r.goneWhen.path)).toLowerCase()); if (!remote || remote.length > 100) return { kind: 'other' }; if (r.gone.includes(event) || dropped) return { kind: 'gone', remote }; if (!r.new.includes(event)) return { kind: 'other' };
      let full = message; if (r.fetch) { const url = String(pick(message, r.fetch) ?? ''); if (!url.startsWith(`${r.url}/`)) fail('invalid', 'That order is not at the right address'); const a = await (o.http ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { Authorization: `Bearer ${await token(o)}` } }); if (!a.ok) throw new Error(`${r.title} answered ${a.status}`); full = await a.json(); }
      const x = pick(full, r.order.root[0]) ?? {}, items = first(x, r.order.items) ?? []; return { kind: 'new', order: { ref: String(first(x, r.order.ref) ?? remote).slice(0, 60), remote, name: String(first(x, r.order.name) ?? r.title).slice(0, 80), phone: String(first(x, r.order.phone) ?? '').slice(0, 30), note: String(first(x, r.order.note) ?? '').slice(0, 300), total: whole(first(x, r.order.total)), accepted: !!r.accepted, lines: (Array.isArray(items) ? items : []).slice(0, 100).map(i => ({ code: String(first(i, r.item.code) ?? ''), name: String(first(i, r.item.name) ?? 'Item').slice(0, 80), qty: whole(first(i, r.item.qty) ?? 1) || 1, price: whole(first(i, r.item.price)) })) } };
    },
    /** What to answer straight away. */
    reply(order) { return r.reply ? put(r.reply, { order }) : { ok: true }; },
    /** Tell the company the shop said yes or no. Does nothing for a company that does not ask. */
    async answer(remote, status, why, o) { const a = r.answers[status]; if (!a) return; const q = await (o.http ?? fetch)(r.url + put(a.path, { id: encodeURIComponent(remote) }), { method: a.method, redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { Authorization: `Bearer ${await token(o)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(put(a.body, { why })) }); if (!q.ok) throw new Error(`${r.title} answered ${q.status}`); } };
}
/** Not connected. */
const off = title => ({ name: 'none', title: 'Not connected', about: `Orders from ${title} do not reach the till.`, fields: [], real: () => false, read: async () => ({ kind: 'other' }), reply: () => ({}), answer: async () => {} });
/** Every delivery app, each with its own on and off, so a shop can use several. */
export const APPS = Object.fromEntries(readdirSync(DIR).filter(f => f.endsWith('.json')).sort().map(f => { const p = fromFile(JSON.parse(readFileSync(new URL(f, DIR), 'utf8'))), registry = new Registry(p.title, ['real', 'read', 'reply', 'answer']); registry.register(off(p.title)).register(p); return [p.name, { registry, start: 'none', title: p.title }]; }));
