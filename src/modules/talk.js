// Talk to Stokzo. Somebody says or types a job, and gets an answer, or a plan to say yes to. A plan is only a list of the same requests the buttons make, so every permission is checked again when it runs.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { gbp } from '../shared/Money.js';
import { id, text } from '../shared/Validator.js';
import { addDays, local, niceDay } from '../shared/Clock.js';
import { limit } from '../shared/Guard.js';
import { amountText } from '../../shared/rules.js';
import { understand } from '../../shared/talk.js';
import { NEEDS } from '../server/needs.js';
import { permsOf } from './people.js';
import { products as productsOf, expiringSoon } from './stock.js';
import { checks } from './care.js';
import { trips } from './trips.js';

/** "1 bill" or "3 bills", and a list of names that stops before it gets long. */
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`, names = (l, most = 5) => l.slice(0, most).join(', ') + (l.length > most ? ` and ${l.length - most} more` : '');
/** The days a question is about, and how to say them. */
function span(shop, day) { const today = local(shop.timezone).date; return { today: [today, today, 'today'], yesterday: [addDays(today, -1), addDays(today, -1), 'yesterday'], tomorrow: [addDays(today, 1), addDays(today, 1), 'tomorrow'], week: [addDays(today, -6), today, 'in the last 7 days'] }[day]; }
/** May this person see takings and costs? */
const seesMoney = c => c.level === 3 || (c.auth === 'password' && !!c.person.can_reports);

/** Each question, answered from the shop's own records in a sentence or two. */
const ANSWERS = {
  /** How much of something is left. */
  stock: (c, w) => { const p = w.about.product; return `${p.stock > 0 ? `${amountText(p.stock, p.soldBy)} of ${p.name} left` : `No ${p.name} left`}${p.low && p.suggest ? `. Order ${amountText(p.suggest, p.soldBy)}` : ''}.`; },
  /** What something costs the customer. */
  price: (c, w) => { const p = w.about.product; return `${p.name} is ${gbp(p.price)}${p.soldBy === 'weight' ? ' a kilogram' : ''}${p.offerQty ? `, or ${p.offerQty} for ${gbp(p.offerPrice)}` : ''}.`; },
  /** What was taken. */
  takings: async (c, w) => { if (!seesMoney(c)) return 'Only the owner, or somebody they allow, can hear that. Sign in with your password if that is you.'; const [from, to, when] = span(c.shop, w.day === 'tomorrow' ? 'today' : w.day), r = await c.db.get(`SELECT COALESCE(SUM(total),0)::int AS t,COUNT(*) FILTER (WHERE kind='sale') AS n FROM sales WHERE local_date BETWEEN ? AND ?`, from, to); return `${gbp(r.t)} ${when}, from ${many(r.n, 'sale')}.`; },
  /** How many of something were sold. */
  sold: async (c, w) => { const [from, to, when] = span(c.shop, w.day === 'tomorrow' ? 'today' : w.day), p = w.about.product, r = await c.db.get('SELECT COALESCE(SUM(sold),0)::int AS n FROM product_days WHERE product_id=? AND day BETWEEN ? AND ?', p.id, from, to); return `${amountText(r.n, p.soldBy)} of ${p.name} sold ${when}. ${amountText(p.stock, p.soldBy)} left.`; },
  /** What is running low. */
  low: (c, w, list) => { const low = list.filter(p => p.low); return low.length ? `${many(low.length, 'product')} to order: ${names(low.map(p => p.name))}.` : 'Nothing is running low.'; },
  /** What is close to its date. */
  dates: async c => { const l = await expiringSoon(c); return l.length ? `${many(l.length, 'batch', 'batches')} near the date: ${names(l.map(e => `${e.name} on ${niceDay(e.expires_on)}`), 3)}.` : 'Nothing goes out of date soon.'; },
  /** Who is on the rota. */
  working: async (c, w) => { const [day, , when] = span(c.shop, w.day === 'week' ? 'today' : w.day), l = await c.db.all(`SELECT u.name,r.starts_at,r.ends_at FROM rota r JOIN users u ON u.id=r.user_id WHERE (r.starts_at AT TIME ZONE ?)::date=? ORDER BY r.starts_at`, c.shop.timezone, day); return l.length ? `Working ${when}: ${l.map(s => `${s.name.split(' ')[0]} ${local(c.shop.timezone, s.starts_at).time} to ${local(c.shop.timezone, s.ends_at).time}`).join(', ')}.` : `Nobody is on the rota ${when}.`; },
  /** How today's checks are going. */
  checks: async c => { const d = await checks(c), hot = d.items.filter(i => i.at && !i.ok); return `${d.done} of ${d.items.length} checks done today.${hot.length ? ` Not right: ${names(hot.map(i => i.name))}.` : ''}`; },
  /** What has to be paid soon. */
  bills: async c => { if (c.level < 3) return 'Only the owner can hear that.'; const day = local(c.shop.timezone).date, l = await c.db.all('SELECT name,amount,due_on FROM bills WHERE paid_on IS NULL AND removed_at IS NULL AND due_on<=? ORDER BY due_on', addDays(day, config.bills.soonDays)); return l.length ? `${many(l.length, 'bill')} to pay, ${gbp(l.reduce((t, b) => t + b.amount, 0))} in all: ${names(l.map(b => `${b.name} by ${niceDay(b.due_on)}`), 3)}.` : 'No bills are due this week.'; },
  /** Where to buy what is low. */
  trip: async c => { if (c.level < 2) return 'A manager can see that.'; const t = await trips(c, {}, null, {}); if (!t.needs.length) return 'Nothing needs buying.'; if (!t.best) return 'I do not know any prices yet. Add them in Orders, Cheapest trip.'; return `Go to ${t.best.stops.map(s => t.suppliers.find(x => x.id === s)?.name).join(', then ')}. ${gbp(t.best.spend)} for ${t.best.lines.length} of ${many(t.needs.length, 'product')}.`; },
};
const REASON = { theft: 'stolen', expired: 'out of date', breakage: 'broken', own_use: 'own use' };
/** Each change: what the plan says, and the requests that do it. */
const PLANS = {
  /** A delivery. */
  in: (c, w) => ({ title: 'Book in', lines: w.items.map(i => `${amountText(i.qty, i.product.soldBy)} ${i.product.name}${i.packs ? ` (${many(i.packs, 'case')})` : ''}. Now ${amountText(i.product.stock, i.product.soldBy)}, then ${amountText(i.product.stock + i.qty, i.product.soldBy)}`), steps: [{ path: '/stock/receive', body: { reference: 'By voice', lines: w.items.map(i => ({ productId: i.product.id, qty: i.qty })) } }], done: 'Booked in' }),
  /** A count. */
  count: (c, w) => ({ title: 'Set the count', lines: w.items.map(i => `${i.product.name}: ${amountText(i.qty, i.product.soldBy)}, instead of ${amountText(i.product.stock, i.product.soldBy)}`), steps: w.items.map(i => ({ path: '/stock/adjust', body: { productId: i.product.id, reason: 'count', qty: i.qty } })), done: 'Counted' }),
  /** Something lost. */
  waste: (c, w) => ({ title: `Take off as ${REASON[w.reason]}`, lines: w.items.map(i => `${amountText(i.qty, i.product.soldBy)} ${i.product.name}`), steps: w.items.map(i => ({ path: '/stock/adjust', body: { productId: i.product.id, reason: w.reason, qty: i.qty } })), done: 'Taken off' }),
  /** A new price. */
  price: (c, w) => { const p = w.items[0].product; return { title: 'Change the price', lines: [`${p.name}: ${gbp(w.price)}, instead of ${gbp(p.price)}`, ...(Math.abs(w.price - p.price) > p.price * .5 ? ['That is a big change. Check it.'] : [])], steps: [{ path: '/products/change', body: { items: [{ id: p.id, was: { price: p.price }, price: w.price }] } }], done: 'Price changed' }; },
  /** A draft order for each supplier. */
  order: (c, w) => ({ title: 'Make a draft order', lines: w.items.map(i => `${amountText(i.qty, i.product.soldBy)} ${i.product.name}${i.product.supplier ? ` from ${i.product.supplier}` : ''}`), steps: [...Map.groupBy(w.items, i => i.product.supplierId ?? null)].map(([supplierId, l]) => ({ path: '/orders', body: { supplierId, note: 'By voice', lines: l.map(i => ({ productId: i.product.id, qty: i.qty })) } })), done: 'Order made. Send it from Orders' }),
  /** Something to sell. The till puts it in the basket itself. */
  sell: (c, w) => ({ title: 'Put in the basket', lines: w.items.map(i => `${amountText(i.qty, i.product.soldBy)} ${i.product.name}`), basket: w.items.map(i => ({ id: i.product.id, qty: i.qty })), steps: [], needs: '/api/sales', done: 'In the basket' }),
  /** A temperature. */
  check: (c, w) => ({ title: w.check.name, lines: [`${w.value}°C`, ...((w.check.low != null && w.value < w.check.low) || (w.check.high != null && w.value > w.check.high) ? [`That is outside ${w.check.low} to ${w.check.high}. Write what you did about it.`] : [])], note: (w.check.low != null && w.value < w.check.low) || (w.check.high != null && w.value > w.check.high), steps: [{ path: '/checks/do', body: { id: w.check.id, value: w.value } }], done: 'Checked' }),
  /** Something the shop does not have. */
  wanted: (c, w) => ({ title: 'Somebody asked for', lines: [w.name], steps: [{ path: '/asks', body: { name: w.name.slice(0, 60) } }], done: 'Written down' }),
};
const LEVEL = { price: 2, order: 2 }, HUH = { empty: 'I did not hear anything.', check: 'I do not know that fridge. Add it in Checks first.', meaning: 'I did not understand that. Try "add 24 cola", "how many Merlot are left?" or "3 milk out of date".' };
/** Work out one sentence. `picks` holds the products somebody chose instead of the first guess, by place in the list. */
export async function talk(c, b) {
  const { db, user, person } = c; await limit(db, 'talk', person.id); const said = text(b.words, 'Say something', { max: 300 }), list = await productsOf(c), items = (await checks(c)).items, w = understand(said, { products: list, checks: items });
  if (w.go) return { said, go: w.go }; if (w.ask) return { said, answer: await ANSWERS[w.ask](c, w, list), ...(w.about && !w.about.sure ? { guessed: true } : {}) };
  if (w.huh) return { said, answer: HUH[w.huh] ?? `${w.lost.map(l => (l.why === 'number' ? `How many ${l.lost}? Say it again with a number` : `I cannot find "${l.lost}" in your products`)).join('. ')}.`, lost: true };
  for (const [n, pick] of Object.entries(b.picks ?? {})) if (w.items?.[n]) { const i = w.items[n], p = list.find(x => x.id === id(pick)) ?? fail('invalid', 'Product not found'); if (i.packs) i.qty = Math.round(i.packs) * p.caseSize; Object.assign(i, { others: [i.product, ...i.others].filter(x => x.id !== p.id).slice(0, 4), product: p, sure: true }); }
  if (user.role === 'staff' && LEVEL[w.do] > 1) return { said, answer: 'A manager needs to do that. Sign in with your password if that is you.', lost: true };
  const plan = PLANS[w.do](c, w), may = permsOf(person), need = [plan.needs, ...plan.steps.map(s => `/api${s.path}`)].map(p => NEEDS[p]).find(n => n && !may[n]); if (need) return { said, answer: 'The owner has not switched that on for you.', lost: true };
  return { said, plan: { ...plan, needs: undefined, items: (w.items ?? []).map(i => ({ id: i.product.id, name: i.product.name, sure: i.sure, others: (i.others ?? []).map(o => ({ id: o.id, name: o.name })) })) } };
}
