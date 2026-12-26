// Talks to the server.
import { S, changed, memory, undoable } from './store.js';

/** Told when the connection returns. The till uses it to send waiting sales. */
export const online = { again() {} };
/** Remember whether the server can be reached, and send waiting sales when it comes back. */
function setOnline(v) { if (S.online !== v) { S.online = v; changed(); if (v) online.again(); } }
/** Ask the server for something, or send it something. Says so clearly when there is no connection. */
export async function api(path, body) {
  let r;
  try { r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(body && /^\/(card(\/.*\/signature)?|deliveries\/check|accounts\/send)$/.test(path) ? 120000 : 12000) }); }
  catch { setOnline(false); throw Object.assign(new Error('No connection to the shop server'), { offline: true }); }
  setOnline(true);
  const j = await r.json().catch(() => { if (r.ok) throw Object.assign(new Error('The answer was cut off. Try again'), { offline: true }); return null; }); // half an answer is no answer
  if (!r.ok) {
    if (r.status >= 500) S.fault = `${path.split('?')[0]}: ${j?.error ?? r.status}`; // sent along when somebody asks for help
    if (r.status === 401 && path !== '/login' && !path.startsWith('/desk/') && S.me) { S.me = null; changed(); }
    throw Object.assign(new Error(j?.error ?? 'Something went wrong'), { code: j?.code, status: r.status });
  }
  if (body) undoable.offer(j?.undo ?? null);
  return j;
}
/** Get who is signed in and every product, or the last saved copy when offline. */
export async function load() {
  try {
    [S.me, S.products] = [await api('/me'), []]; S.products = await api('/products');
    memory.set('cache', { me: S.me, products: S.products });
  } catch (e) {
    if (!e.offline) S.me = null; else { const c = memory.get('cache'); if (c) { S.me = c.me; S.products = c.products; } }
  }
  S.ready = true; changed();
}
/** Get who is signed in and the shop's rules again. */
export async function reloadMe() { S.me = await api('/me'); changed(); }
/** Get fresh prices and stock. */
export async function refreshProducts() { S.products = await api('/products'); memory.set('cache', { me: S.me, products: S.products }); changed(); }
/** Hand somebody a small text file. */
export function download(name, text, type = 'text/plain') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
