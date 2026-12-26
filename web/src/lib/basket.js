// What the customer is buying, priced exactly as the server will price it.
import { depositFor, priceLines, barcodeForms, normaliseScan, amountText, scaleLabel, spendPoints, validBarcode, weighTotal } from '../../../shared/rules.js';
import { find as findIn } from '../../../shared/search.js';
import { S, byId, cat, changed, memory, toast, today } from './store.js';
import { A } from './actions.js';
import { api } from './api.js';

/** How this till's scanner behaves, learned by the scanner test. */
export const SC = memory.get('scanner', { prefix: '', end: 'Enter', gap: 80 });
/** Price the whole basket, with every offer. */
export const priceBasket = () => { const out = priceLines(S.basket.map(l => { const p = !l.manual && byId(l.productId); if (l.reductionId) return { productId: null, qty: l.qty, price: l.price }; if (l.extra || l.grams) return { productId: null, qty: 1, price: l.extra || l.pence ? l.price : weighTotal(p?.price ?? 0, l.grams) }; return { productId: l.manual ? null : l.productId, qty: l.qty, price: p?.price ?? l.price, offerQty: p?.offerQty, offerPrice: p?.offerPrice }; }), S.me.deals ?? []); S.basket.forEach((l, i) => { l.total = out[i].total; l.deal = out[i].deal; }); return out; };
/** Points being used now: how many, and the money off. Points never count on tobacco or vapes. */
export function pointsNow() {
  const s = S.me?.shop.loyalty, c = S.customer; if (!s || !c || !S.usePoints || c.points < s.least) return { points: 0, pence: 0 };
  return spendPoints(S.basket.filter(l => !l.extra && !S.me.rules.noPoints.includes(ruleOf(l))).map(l => l.total), c.points, s.worth);
}
/** Bottle and can deposits on what is in the basket. */
export const depositNow = () => { const day = today(); return S.basket.reduce((t, l) => t + (l.extra || l.manual ? 0 : depositFor(S.me.rules.deposit, byId(l.productId) ?? {}, day) * l.qty), 0) * S.me.rules.deposit.pence; };
/** What the customer pays now, after any points. Below zero means the shop pays them, as with a lottery prize. */
export const total = () => priceBasket().reduce((t, l) => t + l.total, 0) - pointsNow().pence + depositNow();
/** How many of a product are in the basket. */
export const inBasket = id => S.basket.reduce((t, l) => t + (l.productId === id ? l.grams ?? l.qty : 0), 0);
/** The age rule of one line. */
export const ruleOf = l => (l.extra && l.extra !== 'service' ? 'none' : l.extra ? S.me.rules.services[l.service]?.age ?? 'none' : cat(l.manual ? l.categoryId : byId(l.productId)?.categoryId)?.rule ?? 'none');
/** The basket as the server wants it. */
export const saleLines = () => (priceBasket(), S.basket).filter(l => !l.extra).map(l => (l.grams ? { productId: l.productId, qty: 1, grams: l.grams, label: l.label, lineTotal: l.total } : l.manual ? { manual: true, categoryId: l.categoryId, price: l.price, qty: l.qty, reason: l.reason, name: l.name, note: l.note, barcode: l.barcode } : { productId: l.productId, qty: l.qty, lineTotal: l.total, ...(l.reductionId ? { reductionId: l.reductionId } : {}) }));

/** Everything a sale sends besides money: goods, gift cards and services, and the customer with any points. */
export const saleBody = () => { const extras = S.basket.filter(l => l.extra).map(l => (l.extra === 'returns' ? { kind: 'returns', count: l.count } : { kind: l.extra, service: l.service, code: l.code, tabId: l.tabId, amount: Math.abs(l.price) })), p = pointsNow(); return { lines: saleLines(), ...(S.order ? { orderId: S.order.id } : {}), ...(extras.length ? { extras } : {}), ...(S.customer ? { customerId: S.customer.id, ...(p.points ? { points: p.points } : {}) } : {}) }; };

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('stokzo-display') : null;
/** Show the basket on the customer's screen, if one is open. */
export const tellCustomer = more => channel?.postMessage({ shop: S.me?.shop.name, looksOver: S.me?.rules.looksOver, total: total(), lines: S.basket.map(l => ({ name: l.name, qty: l.grams ? amountText(l.grams, 'weight') : l.extra ? '' : l.qty, total: l.total, deal: l.deal })), ...more });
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
  if (!canChange()) return; if (p.recalled) return toast(`Do not sell ${p.name}. It has been recalled: ${p.recalled}`);
  if (S.kiosk && p.soldBy === 'weight') return toast('Please ask a member of staff to weigh this');
  if (p.soldBy === 'weight') return A.weigh(p);
  if (!S.basket.length) S.age = null; // every customer gets their own age check
  const l = S.basket.find(x => x.productId === p.id && !x.reductionId);
  if (l) l.qty += qty; else S.basket.push({ productId: p.id, name: p.name, price: p.price, qty });
  S.last = l ?? S.basket.at(-1);
  S.find = ''; basketChanged();
}
/** Put a weight, a gift card or a service in the basket, on its own line. */
export function addLine(line) { if (!canChange()) return; if (!S.basket.length) S.age = null; S.basket.push({ qty: 1, ...line }); S.last = S.basket.at(-1); S.find = ''; basketChanged(); }
/** Products whose name, category or barcode fits what was typed, forgiving the spelling. */
export const search = q => findIn(q, S.products, { read: p => `${p.name} ${p.category}`, codes: p => p.codes });
/** Act on a scanned barcode or typed name. */
export function scan(raw) {
  if (SC.prefix && raw.startsWith(SC.prefix)) raw = raw.slice(SC.prefix.length);
  const code = normaliseScan(raw), forms = barcodeForms(code), digits = /^\d{8,}$/.test(code);
  const p = S.products.find(x => x.codes.some(c => forms.includes(c)));
  if (p) return add(p);
  const cut = S.me.cuts?.find(c => c.code === code), less = cut && byId(cut.productId); if (less) { const l = S.basket.find(x => x.reductionId === cut.id); if ((l?.qty ?? 0) >= cut.left) return toast('All the reduced ones have been sold. Charge the full price.'); if (l) { if (canChange()) { l.qty++; S.last = l; S.find = ''; basketChanged(); } return; } return less.recalled ? add(less) : addLine({ productId: less.id, name: `${less.name}, reduced`, price: cut.price, reductionId: cut.id }); }
  if (S.kiosk) { S.find = ''; return toast('That is not on our system. Please ask a member of staff.'); }
  if (/^\d{4,8}$/.test(code)) api('/look', { typed: code }).catch(() => {}); // it may be somebody asking quietly for help
  const label = scaleLabel(code, S.me.rules.scaleLabels), weighed = label && S.products.find(x => x.soldBy === 'weight' && x.codes.includes(label.plu));
  if (weighed) return addLine({ productId: weighed.id, name: weighed.name, label: code, grams: label.grams ?? Math.max(1, Math.round((label.pence * 1000) / Math.max(1, weighed.price))), pence: !!label.pence, price: label.pence ?? weighed.price });
  if (S.me.shop.gifts && code.length === S.me.rules.gifts.digits && code.startsWith(S.me.rules.gifts.starts)) return A.giftScan(code);
  const { items: hits, guessed } = search(raw);
  if (!digits && hits.length === 1 && !guessed) return add(hits[0]); // a guess is shown, never sold without a tap
  if (!digits && hits.length) return;
  const known = /^\d{8,14}$/.test(code); A.manual({ barcode: known ? code : '', name: /^\d+$/.test(code) ? '' : raw, misread: known && !validBarcode(code) });
}
/** Scanners type like a keyboard. Catch a scan even when nothing is selected. Returns a function that stops. */
export function catchScans() {
  let typed = '', last = 0, timer; const done = () => { if (typed.length >= 6) scan(typed); typed = ''; };
  const key = e => {
    if (S.view !== 'till' || !S.me || S.attempt || S.dialog || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if (e.timeStamp - last > SC.gap) typed = '';
    last = e.timeStamp;
    if (e.key === SC.end && typed.length >= 6) { e.preventDefault(); done(); }
    else if (e.key.length === 1) { typed += e.key; if (SC.end === 'none') { clearTimeout(timer); timer = setTimeout(done, 120); } }
  };
  document.addEventListener('keydown', key); return () => { clearTimeout(timer); document.removeEventListener('keydown', key); };
}
