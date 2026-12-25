// Asks the Python advice service for tips and the week ahead. The shop never waits long for it, and never stops because of it.
import { createHmac } from 'node:crypto';
import { config } from '../shared/Config.js';

const own = { key: null, url: null, log: () => {}, restUntil: 0 };
/** Say where the service is and which key we share with it. Without a key, advice is switched off and nothing is called. */
export function useAdvice({ key, url, log = () => {} } = {}) { Object.assign(own, { key: key || null, url: url || config.advice.url, log, restUntil: 0 }); }
/** Is advice switched on here? */
export const adviceOn = () => !!own.key;
/** Tips and the week ahead for one shop: { tips, forecast }. Null when advice is off, or the service is not answering. */
export async function askAdvice(shop) {
  if (!own.key || Date.now() < own.restUntil) return null;
  try {
    const body = JSON.stringify({ org: shop.org_id, shop: shop.id, at: Date.now() }), signature = createHmac('sha256', own.key).update(body).digest('hex');
    const r = await fetch(`${own.url}/advice`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Stokzo-Signature': signature }, redirect: 'error', signal: AbortSignal.timeout(config.advice.timeoutMs) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    const a = await r.json(); if (!Array.isArray(a?.tips) || !Array.isArray(a?.forecast?.days)) throw new Error('answered with something else');
    return a;
  } catch (e) {
    own.restUntil = Date.now() + config.advice.restSeconds * 1000; // a short rest, so the next screens do not wait for it too
    own.log({ level: 'warn', event: 'advice_unavailable', reason: String(e?.cause?.code ?? e?.message ?? e).slice(0, 200) }); return null;
  }
}
