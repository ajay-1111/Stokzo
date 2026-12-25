// What the customer is buying, priced exactly as the server will price it.
import { priceLines, barcodeForms, normaliseScan, validBarcode } from '../../../shared/rules.js';
import { find as findIn } from '../../../shared/search.js';
import { S, byId, cat, changed, memory, toast } from './store.js';
import { A } from './actions.js';

/** How this till's scanner behaves, learned by the scanner test. */
export const SC = memory.get('scanner', { prefix: '', end: 'Enter', gap: 80 });
/** Price the whole basket, with every offer. */
export const priceBasket = () => { const out = priceLines(S.basket.map(l => { const p = !l.manual && byId(l.productId); return { productId: l.manual ? null : l.productId, qty: l.qty, price: p?.price ?? l.price, offerQty: p?.offerQty, offerPrice: p?.offerPrice }; }), S.me.deals ?? []); S.basket.forEach((l, i) => { l.total = out[i].total; l.deal = out[i].deal; }); return out; };
/** What the basket comes to. */
export const total = () => priceBasket().reduce((t, l) => t + l.total, 0);
/** How many of a product are in the basket. */
export const inBasket = id => S.basket.reduce((t, l) => t + (l.productId === id ? l.qty : 0), 0);
/** The age rule of one line. */
export const ruleOf = l => cat(l.manual ? l.categoryId : byId(l.productId)?.categoryId)?.rule ?? 'none';
/** The basket as the server wants it. */
export const saleLines = () => (priceBasket(), S.basket).map(l => (l.manual ? { manual: true, categoryId: l.categoryId, price: l.price, qty: l.qty, reason: l.reason, name: l.name, note: l.note, barcode: l.barcode } : { productId: l.productId, qty: l.qty, lineTotal: l.total }));

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('stokzo-display') : null;
/** Show the basket on the customer's screen, if one is open. */
export const tellCustomer = more => channel?.postMessage({ shop: S.me?.shop.name, looksOver: S.me?.rules.looksOver, total: total(), lines: S.basket.map(l => ({ name: l.name, qty: l.qty, total: l.total, deal: l.deal })), ...more });
/** Answer a customer screen that has just opened. */
export const onCustomerOpen = fn => { const f = e => { if (e.data === 'hello') fn(); }; channel?.addEventListener('message', f); return () => channel?.removeEventListener('message', f); };
/** Hear what the till beside this customer screen is doing. */
export const hearTill = fn => { const f = e => { if (e.data !== 'hello') fn(e.data); }; channel?.addEventListener('message', f); channel?.postMessage('hello'); return () => channel?.removeEventListener('message', f); };

/** Something in the basket changed, so any earlier check or approval no longer counts. */
export function basketChanged() { S.saleId = null; S.approver = null; priceBasket(); memory.set('basket', S.basket); changed(); tellCustomer(); }
/** The basket is locked while a card payment is running. */
export function canChange() { if (S.attempt || S.busy) { toast('Finish the card payment first'); return false; } return true; }
/** Put a product in the basket. */
export function add(p, qty = 1) {
  if (!canChange()) return;
  if (!S.basket.length) S.age = null; // every customer gets their own age check
  const l = S.basket.find(x => x.productId === p.id);
  if (l) l.qty += qty; else S.basket.push({ productId: p.id, name: p.name, price: p.price, qty });
  S.last = l ?? S.basket.at(-1);
  S.find = ''; basketChanged();
}
/** Products whose name, category or barcode fits what was typed, forgiving the spelling. */
export const search = q => findIn(q, S.products, { read: p => `${p.name} ${p.category}`, codes: p => p.codes });
/** Act on a scanned barcode or typed name. */
export function scan(raw) {
  if (SC.prefix && raw.startsWith(SC.prefix)) raw = raw.slice(SC.prefix.length);
  const code = normaliseScan(raw), forms = barcodeForms(code), digits = /^\d{8,}$/.test(code);
  const p = S.products.find(x => x.codes.some(c => forms.includes(c)));
  if (p) return add(p);
  const { items: hits, guessed } = search(raw);
  if (!digits && hits.length === 1 && !guessed) return add(hits[0]); // a guess is shown, never sold without a tap
  if (!digits && hits.length) return;
  const known = /^\d{8,14}$/.test(code); A.manual({ barcode: known ? code : '', name: /^\d+$/.test(code) ? '' : raw, misread: known && !validBarcode(code) });
}
/** Scanners type like a keyboard. Catch a scan even when nothing is selected. Returns a function that stops. */
export function catchScans() {
  let typed = '', last = 0, timer; const done = () => { if (typed.length >= 6) scan(typed); typed = ''; };
  const key = e => {
    if (S.view !== 'till' || !S.me || S.dialog || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if (e.timeStamp - last > SC.gap) typed = '';
    last = e.timeStamp;
    if (e.key === SC.end && typed.length >= 6) { e.preventDefault(); done(); }
    else if (e.key.length === 1) { typed += e.key; if (SC.end === 'none') { clearTimeout(timer); timer = setTimeout(done, 120); } }
  };
  document.addEventListener('keydown', key); return () => { clearTimeout(timer); document.removeEventListener('keydown', key); };
}
