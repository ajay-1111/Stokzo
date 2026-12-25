// Makes a card machine connection out of a settings file, so a new brand needs no code.
// Each file in config/card-machines describes one brand: which boxes the owner fills in, and which requests start, check, cancel and refund a payment.
// The money rules live here and are the same for every brand. docs/hardware.md explains how to write one.
import { readFileSync, readdirSync } from 'node:fs';
import { config } from '../shared/Config.js';
import { AppError, fail } from '../shared/errors.js';
import { wait } from '../shared/Clock.js';

/** Look inside an answer with a path such as "data.items.0.title". */
export const pick = (o, path) => (path ? path.split('.').reduce((v, k) => (v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined), o) : o);
/** Put values into a text, a list or an object. "{amount}" on its own stays a number. */
function fill(t, v, safe = x => x) {
  if (Array.isArray(t)) return t.map(x => fill(x, v, safe));
  if (t && typeof t === 'object') return Object.fromEntries(Object.entries(t).map(([k, x]) => [k, fill(x, v, safe)]).filter(([, x]) => x !== undefined && x !== ''));
  if (typeof t !== 'string') return t;
  const whole = t.match(/^\{(\w+)\}$/); if (whole) return v[whole[1]];
  return t.replace(/\{(\w+)\}/g, (_, k) => safe(String(v[k] ?? '')));
}
/** The parts every file must have, and the ones each request needs. */
const NEEDS = ['name', 'title', 'about', 'fields', 'url', 'headers', 'machines', 'start', 'check', 'cancel', 'refund'];
/** Stop at once, with a clear reason, if a file has a mistake. Better when the server starts than with a customer waiting. */
function checkFile(r, file) {
  const bad = why => { throw new Error(`${file}: ${why}`); };
  for (const k of NEEDS) if (!r[k]) bad(`"${k}" is missing`);
  if (![r.url.live, r.url.practice ?? r.url.live].every(u => /^https:\/\/[a-z0-9.-]+$/i.test(u))) bad('"url" must start with https:// and have no path');
  for (const c of [r.machines, ...r.start, r.check, ...(r.check.then ? [r.check.then] : []), r.cancel, r.refund]) if (!c.get === !c.post) bad('every request needs either "get" or "post"');
  for (const c of [r.check, ...(r.check.then ? [r.check.then] : [])]) if (!c.status || !Array.isArray(c.approved) || !Array.isArray(c.declined)) bad('"check" needs "status", "approved" and "declined"');
  if (!r.start.at(-1).keep && !r.start.some(s => s.keep)) bad('"start" must keep the number the company gives the payment');
  return r;
}

/** Turn one settings file into a card machine plug-in. */
export function fromRecipe(r) {
  /** Everything a request can use: the owner's boxes, this payment, and numbers kept from earlier answers. */
  const values = o => ({ ...o, reference: String(o.id ?? '').replaceAll('-', ''), currency: config.app.currency, pounds: o.amount == null ? undefined : o.amount / 100, partner: config.app.title, ...JSON.parse(o.ref || '{}') });
  /** One request. A lost connection is marked, because the money may still have moved. */
  async function call(o, step) {
    const v = values(o), base = o.practice && r.url.practice ? r.url.practice : r.url.live; let a;
    try {
      a = await (o.http ?? fetch)(base + fill(step.get ?? step.post, v, encodeURIComponent), { method: step.get ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...fill(r.headers, v), ...fill(step.headers ?? {}, v) }, body: step.post ? JSON.stringify(fill(step.body ?? {}, v)) : undefined });
    } catch { throw Object.assign(new Error(`${r.title} could not be reached`), { unreachable: true }); }
    const j = await a.json().catch(() => ({})); if (a.ok) return j;
    throw Object.assign(new Error(String(pick(j, r.error) ?? 'the request was refused').slice(0, 200)), { http: a.status, unreachable: a.status >= 500 || a.status === 429 });
  }
  /** Keep numbers from an answer for later requests. */
  async function keep(o, step, answer) { if (!step.keep) return; o.ref = JSON.stringify({ ...JSON.parse(o.ref || '{}'), ...Object.fromEntries(Object.entries(step.keep).map(([k, p]) => [k, pick(answer, p)])) }); await o.saveRef(o.ref); }
  /** Read a payment's state in our three words. Anything not listed in the file is unclear, never declined. */
  async function read(o, step = r.check) {
    const a = await call(o, step), s = String(pick(a, step.status)), found = step.approved.includes(s) ? 'approved' : step.declined.includes(s) ? 'declined' : 'unknown';
    if (!step.then || !step.then.when.includes(s)) return found;
    await keep(o, step.then, a); return read(o, step.then);
  }
  const me = {
    name: r.name, title: r.title, about: r.about, linked: true, fields: [...r.fields, ...(r.url.practice ? [{ name: 'practice', label: 'This is a practice account', type: 'checkbox' }] : []), { name: 'machineId', label: 'Card machine', type: 'choice', optional: true }],
    /** Check the key by asking for the machines on the account, then let the owner pick one. */
    async setup(o) {
      let all; try { const m = r.machines, list = pick(await call(o, m), m.list); all = (Array.isArray(list) ? list : []).map(x => ({ id: String(pick(x, m.id)).replace(m.strip ?? '', ''), name: String(pick(x, m.name) ?? pick(x, m.id)), online: m.on ? m.on.is.includes(String(pick(x, m.on.path))) : true })); }
      catch (e) { fail('card_setup', [400, 401, 403, 404].includes(e.http) ? `${r.title} did not accept those details. Check each one, and that the key may see card machines and take payments.` : `${r.title} could not be reached. Try again.`, 409); }
      if (!o.machineId) return { choose: { field: 'machineId', options: all.map(({ id, name, online }) => ({ id, name, online })) } };
      const x = all.find(a => a.id === o.machineId) ?? fail('invalid', 'That card machine is not on this account'); return { live: !o.practice, label: x.name };
    },
    /** Ask what happened. */
    async lookup(o) {
      if (!o.ref) return { status: 'unknown' };
      try { return { status: await read(o) }; }
      catch (e) { const { at = 0 } = JSON.parse(o.ref); return { status: e.http === 404 && r.check.goneAfterSeconds && Date.now() - at > r.check.goneAfterSeconds * 1000 ? 'declined' : 'unknown' }; } // never started, and too late to start now
    },
    /** Send the amount to the machine and wait for the answer. */
    async take(o) {
      o.ref = JSON.stringify({ at: Date.now() }); await o.saveRef(o.ref);
      for (const [i, step] of r.start.entries()) {
        try { await keep(o, step, await call(o, step)); }
        catch (e) {
          // Only the last request reaches the card machine, so nothing can have been taken before it.
          if (i === r.start.length - 1 && e.unreachable) return { status: 'unknown' };
          return { status: 'declined', message: `${e.http ? 'The card machine did not start. Check it is on, connected and not busy' : 'The card company did not answer. Nothing was taken'}. Then try again, or take cash.` };
        }
      }
      return me.watch(o);
    },
    /** Watch until the machine finishes or takes too long. */
    async watch(o) {
      for (const end = Date.now() + (o.waitMs ?? 75000); Date.now() < end; await wait(o.pollMs ?? 1500)) { const l = await me.lookup(o); if (l.status !== 'unknown') return l.status === 'declined' ? { ...l, message: 'The card was not accepted. Try another card or take cash.' } : l; }
      return { status: 'unknown' };
    },
    /** Stop a payment that has not finished. Only the card company saying so counts as stopped. */
    async cancel(o) {
      const l = await me.lookup(o); if (l.status !== 'unknown' || !o.ref) return l;
      try { await call(o, r.cancel); } catch { /* it may be too late to cancel, so ask what happened instead */ }
      return me.watch({ ...o, waitMs: Math.min(o.waitMs ?? 8000, 8000) });
    },
    /** Send money back. The same refund number is sent every time, so repeating it is safe where the company supports that. */
    async refund(o) {
      let ref = o.ref;
      try {
        if (r.refund.first) { const a = await call(o, r.refund.first), save = { ...o, saveRef: async () => {} }; await keep(save, r.refund.first, a); ref = save.ref; }
        return { ref: String(pick(await call({ ...o, ref }, r.refund), r.refund.id) ?? o.id) };
      } catch (e) { throw new AppError(409, 'card_refund', e.unreachable ? `${r.title} did not answer. ${r.refund.repeatable ? 'Press Refund again: it will not refund twice.' : 'Check your card company’s app before trying again, so it is not refunded twice.'}` : `${r.title} refused the refund: ${e.message}`); }
    },
  };
  return me;
}
/** Every brand described in the settings folder. */
export function readRecipes(folder = new URL('../../config/card-machines/', import.meta.url)) {
  return readdirSync(folder).filter(f => f.endsWith('.json')).sort().map(f => { let r; try { r = JSON.parse(readFileSync(new URL(f, folder), 'utf8')); } catch (e) { throw new Error(`${f} cannot be read: ${e.message}`); } return fromRecipe(checkFile(r, f)); });
}
