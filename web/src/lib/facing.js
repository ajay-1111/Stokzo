// The till's side of the customer screen: what the customer sees, and what happens when they tap something. A second monitor hears it directly; a tablet gets it through the server.
import { nearOffers, roundUp, slides } from '../../../shared/customer.js';
import { amountText } from '../../../shared/rules.js';
import { api } from './api.js';
import { addLine, basketChanged, canChange, depositNow, pointsNow, ruleOf, total } from './basket.js';
import { gbp } from './format.js';
import { S, byId, changed, memory, toast } from './store.js';

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('stokzo-display') : null;
let last = null, soon = 0;
/** Is this the charity line? */
const isCharity = l => l.extra === 'service' && l.service === 'charity';
/** Everything the customer should see now. `more` says what is happening, such as paying by card. */
function view(more = {}) {
  const { shop, rules, deals = [] } = S.me, opts = shop.screen, never = rules.neverShown, sum = total(), used = pointsNow(), who = S.customer, given = S.basket.find(isCharity);
  const lines = S.basket.filter(l => !isCharity(l)).map(l => { const p = byId(l.productId), was = l.extra || l.grams || l.reductionId ? l.total : (p?.price ?? l.price) * l.qty; return { name: l.name, qty: l.grams ? amountText(l.grams, 'weight') : l.extra ? '' : l.qty, each: l.extra || l.grams ? null : p?.price ?? l.price, total: l.total, was, deal: l.deal ?? null, cut: !!l.reductionId, newest: l === S.last, p: p ? { id: p.id, name: p.name, category: p.category } : null }; }), saved = lines.reduce((t, l) => t + l.was - l.total, 0);
  return { shop: shop.name, words: opts.words, looksOver: rules.looksOver, stage: lines.length ? 'shopping' : 'idle', lines, items: S.basket.reduce((t, l) => t + (l.extra ? 0 : l.grams ? 1 : l.qty), 0), before: lines.reduce((t, l) => t + l.was, 0), saved, deposit: depositNow(), total: sum,
    points: who && shop.loyalty ? { name: who.name.split(' ')[0], have: who.points, used: used.points, off: used.pence, earns: Math.floor((S.basket.filter(l => !l.extra && !rules.noPoints.includes(ruleOf(l))).reduce((t, l) => t + l.total, 0) - used.pence) / 100) * shop.loyalty.perPound } : null, askPoints: !!shop.loyalty && opts.points && !who && lines.length > 0, askReceipt: opts.receipts && shop.emailReceipts, receipt: S.receipt?.how ?? null,
    near: nearOffers(S.basket, S.products, deals, never), charity: shop.screen.charity && lines.length ? given ? { given: given.price } : roundUp(sum) ? { ask: roundUp(sum) } : null : null, slides: opts.offers && !lines.length ? slides(S.products, deals, never) : [], ...more };
}
/** Send it to a paired tablet, a moment later, so quick scans go as one. */
function relay() { const id = memory.get('screen'); if (!id) return; clearTimeout(soon); soon = setTimeout(() => { if (S.online) api('/screens/show', { id, show: last }).then(heard, gone); }, 150); }
/** A screen that was disconnected is forgotten. */
const gone = e => { if (e.status === 404) memory.drop('screen'); };
/** Show the customer how things are now. */
export function tellCustomer(more) { if (!S.me) return; last = view(more); channel?.postMessage({ show: last }); relay(); }
/** Paying has stopped without a sale. A refused card stays on show for a moment, so the customer can read it. */
export function restCustomer() { if (last?.stage !== 'declined') return tellCustomer(); const was = last; setTimeout(() => { if (last === was) tellCustomer(); }, 8000); }
/** Answer a customer screen that has just opened, and act on what customers tap. Returns a function that stops. */
export function faceCustomer() {
  const f = e => { if (e.data === 'hello') { if (S.me) { if (last) channel.postMessage({ show: last }); else tellCustomer(); } } else if (e.data?.say) act(e.data); }; channel?.addEventListener('message', f);
  const t = setInterval(() => { const id = memory.get('screen'); if (id && S.me && S.online && !document.hidden) api('/screens/show', { id }).then(heard, gone); }, 2000); return () => { clearInterval(t); channel?.removeEventListener('message', f); };
}
/** What a tablet sent back. */
const heard = r => { for (const v of r?.said ?? []) act(v); };
/** Put a note on the till that stays until somebody has dealt with it. */
function note(words) { S.asked = words; toast(words); }
/** The customer tapped something. Nothing they tap can change a price, take anything out or finish a payment. */
function act(v) {
  if (!S.me) return; const free = !S.attempt && !S.busy;
  if (v.say === 'wrong') { const l = S.basket.filter(x => !isCharity(x))[v.line]; note(l ? `The customer is asking about ${l.name}, ${gbp(l.total)}` : 'The customer has a question'); if (l) { S.last = l; changed(); } }
  else if (v.say === 'want') note(`The customer would like the offer: ${v.name}`); else if (v.say === 'help') note('The customer has a question');
  else if (v.say === 'receipt') { S.receipt = v.how === 'none' ? { how: 'none' } : v; toast(v.how === 'email' ? 'The receipt will go to their email' : v.how === 'paper' ? 'The customer would like a paper receipt' : 'The customer does not need a receipt'); tellCustomer(); }
  else if (v.say === 'phone' && free && S.me.shop.loyalty && !S.customer) api('/customers/find', { q: v.phone }).then(c => { if (c.id) { S.customer = c; toast(`Points for ${c.name}`); changed(); tellCustomer(); } else { note('Their number is not in the points scheme. Would they like to join?'); tellCustomer({ nobody: true }); } }, e => note(e.message));
  else if (v.say === 'charity' && free && canChange()) setCharity(v.yes);
}
/** Add the round-up, or take it off. */
function setCharity(on) { S.basket = S.basket.filter(l => !isCharity(l)); const sum = total(), more = roundUp(sum); if (on && more) { const was = S.last; addLine({ extra: 'service', service: 'charity', name: S.me.rules.services.charity.label, price: more }); S.last = was; } else basketChanged(); }
/** The basket changed after rounding up, so round again. */
export function keepRound() { const l = S.basket.find(isCharity); if (!l) return; const rest = S.basket.filter(x => x !== l), all = S.basket; S.basket = rest; const more = roundUp(total()); S.basket = all; if (!rest.length || !more) S.basket = rest; else if (l.price !== more) l.price = more; }
/** Hear the till beside this screen. Returns a function that stops, and one to answer with. */
export function hearTill(fn) { const f = e => { if (e.data?.show) fn(e.data.show); }; channel?.addEventListener('message', f); channel?.postMessage('hello'); const t = setInterval(() => channel?.postMessage('hello'), 5000); return { stop: () => { clearInterval(t); channel?.removeEventListener('message', f); }, say: v => channel?.postMessage(v) }; }
