// Understands what somebody says or types to Stokzo. It only works out what they mean: the server checks and does it, and nothing changes without a yes.
import { find, simple } from './search.js';

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'], TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** Turn number words into figures: "twenty four" to 24, "a dozen" to 12, "three hundred" to 300. */
export function figures(text) {
  const words = text.toLowerCase().replace(/\bhalf a dozen\b/g, '6').replace(/\b(?:a|one) dozen\b/g, '12').replace(/\b(\w+) dozen\b/g, (_, n) => String((ONES.indexOf(n) > 0 ? ONES.indexOf(n) : Number(n) || 1) * 12)).replace(/([a-z])-([a-z])/g, '$1 $2').split(/\s+/), out = []; let n = null, had = '';
  const flush = () => { if (n !== null) { out.push(String(n)); n = null; had = ''; } };
  for (const w of words) {
    const bare = w.replace(/[,.!?]+$/, ''), end = w.slice(bare.length), one = ONES.indexOf(bare), ten = TENS.indexOf(bare);
    if (ten > 1) { if (had === 'hundred') n += ten * 10; else { flush(); n = ten * 10; } had = 'ten'; } else if (one >= 0 && !(bare === 'one' && n === null && /^(?:of|for)$/.test(words[words.indexOf(w) + 1] ?? ''))) { if (had === 'ten' && one < 10) n += one; else if (had === 'hundred') n += one; else { flush(); n = one; } had = 'one'; }
    else if (bare === 'hundred' && n !== null) { n *= 100; had = 'hundred'; } else if (bare === 'and' && had === 'hundred') continue; else { flush(); out.push(w); continue; }
    if (end) { flush(); out[out.length - 1] += end; }
  }
  flush(); return out.join(' ');
}
/** Read money: "£1.50", "1.50", "90p", "2 pounds 50", "1 pound". Gives pence, or null. */
export function moneyIn(text) {
  let m = /£\s*(\d+)(?:\.(\d{1,2}))?/.exec(text) ?? /\b(\d+)\.(\d{2})\b/.exec(text); if (m) return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  m = /\b(\d+)\s*pounds?(?:\s*(?:and\s*)?(\d{1,2})\s*(?:p|pence)?)?\b/.exec(text); if (m) return Number(m[1]) * 100 + Number(m[2] ?? 0); m = /\b(\d+)\s*(?:p|pence)\b/.exec(text); return m ? Number(m[1]) : null;
}
/** Words people say that are not part of a product's name. */
const FILLER = /\b(?:please|the|some|more|of|bottles?|cans?|packs?|packets?|bags?|units?|items?|to|into|in|on|stock|for|me|we|have|has|had|just|got|and|are|is|there|today|now|left|shelf|system|a|an|our|my|been|were|was)\b/g;
/** Find the product in some words. Keeps other likely ones, so the person can choose. */
function product(words, list) {
  const read = { read: p => `${p.name} ${p.category ?? ''}`, codes: p => p.codes ?? [] }, tidy = simple(words); if (!tidy) return null; const less = simple(tidy.replace(FILLER, ' '));
  for (const t of [tidy, less, less.split(' ').map(w => w.replace(/(?<=..)s$/, '')).join(' ')]) if (t) { const r = find(t, list, read); if (r.items.length) return { product: r.items[0], others: r.items.slice(1, 5), sure: !r.guessed && (r.items.length === 1 || simple(r.items[0].name) === t) }; }
  return null;
}
/** Split "24 cola and 12 crisps" into amounts and products. Each is { qty, cases, ...product } or { lost: words }. */
function amounts(text, list, needNumber = true) {
  const parts = text.split(/\s*(?:,|\band\b|\bplus\b)\s*(?=\d|an? )/).filter(p => p.trim()); return parts.map(p => {
    const m = /\b(\d+(?:\.\d+)?)(?!\d|\s*(?:ml|cl|litres?|l|pk|pack)\b)\s*(kilos?|kgs?|kilograms?|grams?|g\b)?/.exec(p) ?? (/^\s*an?\b/.test(p) ? ['', 1] : null), cases = /\b(?:cases?|boxes|box|trays?|crates?)\b/.test(p), rest = p.replace(m?.[0] || /^\s*an?\b/, ' ').replace(/\b(?:cases?|boxes|box|trays?|crates?)\b/g, ' '); if (!m && needNumber) return { lost: p.trim(), why: 'number' };
    const found = product(rest, list); if (!found) return { lost: rest.replace(/\s+/g, ' ').trim() || p.trim(), why: 'product' }; const n = m ? Number(m[1]) : 1, w = found.product.soldBy === 'weight'; return { ...found, cases, qty: w ? Math.round(n * (/^g/.test(m?.[2] ?? '') ? 1 : 1000)) : Math.round(n) * (cases ? found.product.caseSize ?? 1 : 1), packs: cases ? n : null };
  });
}
const REASONS = [[/\b(?:stolen|nicked|robbed|theft|shoplift\w*)\b/, 'theft'], [/\b(?:out of date|expired|gone off|past (?:its|their|the) date|mouldy|off)\b/, 'expired'], [/\b(?:broken|broke|smashed|damaged|dropped|leaking|burst|breakage)\b/, 'breakage'], [/\b(?:own use|for the shop|took for|staff use)\b/, 'own_use']];
const SCREENS = [[/\b(?:till|checkout)\b/, 'till'], [/\breports?\b/, 'reports'], [/\b(?:money|bills?|bank)\b/, 'money'], [/\brota\b/, 'rota'], [/\borders?\b/, 'orders'], [/\b(?:team|staff|pay)\b/, 'team'], [/\b(?:checks?|fridges?|recalls?)\b/, 'care'], [/\bdevices?\b/, 'devices'], [/\bcustomers?\b/, 'customers'], [/\brecords?\b/, 'log'], [/\b(?:set ?up|settings?)\b/, 'setup'], [/\bhelp\b/, 'support'], [/\bstock\b/, 'stock'], [/\b(?:today|dashboard|home)\b/, 'dashboard']];
/** When somebody asks about a day. */
const dayIn = t => (/\byesterday\b/.test(t) ? 'yesterday' : /\btomorrow\b/.test(t) ? 'tomorrow' : /\b(?:week|7 days)\b/.test(t) ? 'week' : 'today');

/**
 * Work out what was meant. Returns one of:
 *   { ask, about }                     a question: stock, takings, sold, low, dates, price, working, trip, checks, bills
 *   { go }                             open a screen
 *   { do, items, reason, price, ... }  a change: in, count, waste, price, order, sell, check, wanted
 *   { huh }                            not understood, with what was missing
 */
export function understand(said, { products = [], checks = [] } = {}) {
  const t = figures(String(said).replace(/[’`]/g, "'")).replace(/[?!]+/g, ' ').replace(/\b(?:hey|hi|ok|okay)?\s*stok[sz]o\b,?/g, ' ').replace(/^\s*(?:please|can you|could you|i want to|i need to|let's)\s+/, '').replace(/\s+/g, ' ').trim().replace(/\.$/, ''); if (!t) return { huh: 'empty' };
  const items = (words, need) => amounts(words, products, need), list = l => (l.length && l.every(i => i.product) ? null : { huh: 'items', lost: l.filter(i => i.lost), kept: l.filter(i => i.product) }), about = words => product(words, products); let m;
  /* Questions */
  if ((m = /^(?:how many|how much)\s+(.+?)\s+(?:did we sell|have we sold|were sold|was sold|sold)\b(.*)$/.exec(t))) { const p = about(m[1]); return p ? { ask: 'sold', about: p, day: dayIn(t) } : { huh: 'product', lost: [{ lost: m[1] }] }; }
  if (/^(?:how much|what)\b.*\b(?:taken?|takings|made?|sold|sales|earned)\b/.test(t) || /^(?:sales|takings)\b/.test(t)) return { ask: 'takings', day: dayIn(t) };
  if (/\b(?:running (?:low|out)|low on|need to order|should (?:i|we) order|what to order|nearly out)\b/.test(t)) return { ask: 'low' };
  if (/\b(?:cheapest (?:trip|place|shop|wholesaler)|where should (?:i|we) (?:buy|shop|go))\b/.test(t)) return { ask: 'trip' };
  if (/^(?:what|which|anything|is anything).*\b(?:out of date|going off|expir\w*|use by)\b/.test(t)) return { ask: 'dates' };
  if (/^(?:who|who's)\b.*\b(?:work\w*|on|in|shift)\b/.test(t)) return { ask: 'working', day: dayIn(t) };
  if (/\b(?:fridges? (?:ok|all right|alright|fine)|checks? (?:done|left)|are the fridges?|how (?:are|is) the fridges?)\b/.test(t)) return { ask: 'checks' };
  if (/^what(?:'s| is) due\b|\bbills?\b.*\b(?:due|owe|pay)\b|\bwhat do (?:i|we) owe\b/.test(t)) return { ask: 'bills' };
  if ((m = /^(?:what(?:'s| is)|how much (?:is|are|does|do))\s+(?:the )?(?:price (?:of|for) )?(.+?)(?:\s+cost)?$/.exec(t))) { const p = about(m[1]); if (p) return { ask: 'price', about: p }; }
  if ((m = /^(?:how many|how much|have we got|do we have|is there|are there|any)\s+(?:any\s+)?(.+?)(?:\s+(?:do we have|have we got|have we|are there|are left|is left|left|in stock|is there|do we)\b.*)?$/.exec(t))) { const p = about(m[1]); return p ? { ask: 'stock', about: p } : { huh: 'product', lost: [{ lost: m[1] }] }; }
  if ((m = /^(?:open|go to|show me|show|take me to)\s+(.+)$/.exec(t))) { const s = SCREENS.find(([r]) => r.test(m[1])); if (s) return { go: s[1] }; }
  /* Changes */
  if ((m = /^(.*?\b(?:fridge|freezer|chiller)\b.*?)\s*(?:is|at|reads|says|was)?\s*(minus\s+|-)?(\d+(?:\.\d+)?)\s*(?:degrees?|c|°c?)?$/.exec(t))) { const name = m[1].replace(/\b(?:the|is|at|reads|says)\b/g, ' '), low = m[2] ? -1 : 1, hit = find(simple(name), checks.filter(c => c.kind === 'temperature')).items[0] ?? checks.filter(c => c.kind === 'temperature').find(c => simple(name).split(' ').some(w => w.length > 3 && simple(c.name).includes(w))); return hit ? { do: 'check', check: hit, value: low * Number(m[3]) } : { huh: 'check' }; }
  if ((m = /^(?:somebody|someone|a customer|customer)\s+(?:asked for|wants?|wanted|was asking for)\s+(.+)$/.exec(t)) ?? /^asked for\s+(.+)$/.exec(t)) return { do: 'wanted', name: m[1].replace(/^(?:a|an|some)\s+/, '') };
  if (/^(?:order|reorder)\b/.test(t)) { const l = items(t.replace(/^(?:order|reorder)\s+/, '')), bad = list(l); return bad ?? { do: 'order', items: l }; }
  if (/^(?:sell|ring up|ring through)\b/.test(t) || /\b(?:to|in|into) (?:the )?(?:basket|sale|till)\b/.test(t)) { const l = items(t.replace(/^(?:sell|ring up|ring through|add|put)\s+/, '').replace(/\b(?:to|in|into) (?:the )?(?:basket|sale|till)\b/, ''), false), bad = list(l); return bad ?? { do: 'sell', items: l }; }
  const why = REASONS.find(([r]) => r.test(t)); if (why && !/^(?:what|which)/.test(t)) { const l = items(t.replace(why[0], ' ').replace(/^(?:write off|throw away|bin|take off|remove)\s+/, '').replace(/\b(?:got|were|was|are|is|have been|been)\b/g, ' ')), bad = list(l); return bad ?? { do: 'waste', reason: why[1], items: l }; }
  const pence = moneyIn(t); if (pence !== null && /\b(?:price|charge|sell .* for|make|set|change|put)\b/.test(t)) { const p = about(t.replace(/£\s*\d+(?:\.\d+)?|\b\d+\.\d{2}\b|\b\d+\s*(?:pounds?(?:\s*(?:and\s*)?\d{1,2}(?:\s*p(?:ence)?)?)?|p|pence)(?![a-z])/g, ' ').replace(/\b(?:change|set|make|put|charge|price|new|up|down|at|from|should be)\b/g, ' ')); return p ? { do: 'price', items: [p], price: pence } : { huh: 'product', lost: [{ lost: t }] }; }
  if (/^(?:there (?:are|is)|there's|count(?:ed)?|we have|i have|i counted)\b/.test(t) || /^set\b.*\bto \d+$/.test(t)) { const l = items(t.replace(/^(?:there (?:are|is)|there's|count(?:ed)?|we have|i have|i counted|set)\s+/, '').replace(/^(.*?)(?: stock)? to (\d+)$/, '$2 $1')), bad = list(l); return bad ?? { do: 'count', items: l }; }
  if (/^(?:add|book in|book|received?|got|delivery of|delivered|put|stock)\b/.test(t) || /\b(?:arrived|came|delivered)$/.test(t)) { const l = items(t.replace(/^(?:add|book in|book|received?|got|delivery of|delivered|put|stock)\s+/, '').replace(/\b(?:have |has )?(?:arrived|came|delivered)$/, '').replace(/\b(?:to|into|in) (?:the )?stock\b/, '')), bad = list(l); return bad ?? { do: 'in', items: l }; }
  return { huh: 'meaning' };
}
