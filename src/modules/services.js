// Lottery, scratchcards, PayPoint and parcels. The money belongs to those companies, so it is counted in the drawer but never as the shop's own takings.
// This keeps the shop's own record. The company's terminal still does the real work: Stokzo is not connected to it.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { int, oneOf, date } from '../shared/Validator.js';
import { Csv } from '../shared/Csv.js';
import { settings } from './settings.js';
import { checkGiftSale, giftCode } from './gifts.js';
import { checkTabPayment } from './tabs.js';
import { depositBack } from './deposits.js';

const KINDS = config.services;
/** Check the parts of a basket that are not the shop's own goods: gift cards and services. */
export async function checkExtras(ctx, b, today, addRule, limit, broken) {
  const { db, shop } = ctx, tabs = new Set(), on = b.extras?.length ? (await settings(db, shop.id)).services : null; if (b.extras != null && !Array.isArray(b.extras)) fail('invalid', 'The basket is not right');
  if ((b.extras?.length ?? 0) > config.till.maxLines) fail('invalid', 'The basket is too long'); const out = [], codes = new Set();
  for (const x of b.extras ?? []) {
    if (x?.kind === 'gift') { const code = giftCode(x.code); if (codes.has(code)) fail('invalid', 'That gift card is in the basket twice'); codes.add(code); out.push({ kind: 'gift', code, amount: x.amount, name: await checkGiftSale(ctx, code, x.amount, today) }); continue; }
    if (x?.kind === 'tab') { if (tabs.has(x.tabId)) fail('invalid', 'That tab is in the basket twice'); tabs.add(x.tabId); out.push({ kind: 'tab', tab_id: x.tabId, amount: x.amount, name: await checkTabPayment(ctx, x.tabId, x.amount) }); continue; }
    if (x?.kind === 'returns') { out.push(await depositBack(ctx, x.count, today, broken)); continue; }
    oneOf(x?.kind, 'Item', ['gift', 'service', 'tab', 'returns']); const key = oneOf(x.service, 'Service', Object.keys(KINDS)), k = KINDS[key]; if (!on.on.includes(key)) broken('off', `${k.label} is not switched on in this shop`);
    const amount = int(x.amount, 'Amount', { min: 1, max: k.max }); if (k.out && amount > limit) broken('over_limit', `Paying out ${amount / 100} pounds needs a manager to approve it.`);
    if (k.age) addRule(k.age); out.push({ kind: 'service', service: key, name: k.label, amount: k.out ? -amount : amount });
  }
  return out;
}
/** What was taken and paid out for each service between two dates, the shop's share, and what is owed to the company. */
export async function serviceReport({ db, shop }, q) {
  if (date(q.from, 'From') > date(q.to, 'To')) fail('invalid', 'Check the dates'); const rates = (await settings(db, shop.id)).services.commission;
  const rows = await db.all(`SELECT x.service, COUNT(*) AS count, SUM(x.amount) AS amount FROM sale_extras x JOIN sales s ON s.id=x.sale_id WHERE x.kind='service' AND s.local_date BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`, q.from, q.to);
  const list = rows.map(r => { const share = Math.round((Math.abs(r.amount) * (rates[r.service] ?? 0)) / 10000); return { ...r, label: KINDS[r.service]?.label ?? r.service, company: KINDS[r.service]?.company ?? '', share, owed: r.amount - share }; });
  return { from: q.from, to: q.to, list, owed: list.reduce((t, r) => t + r.owed, 0), share: list.reduce((t, r) => t + r.share, 0) };
}
/** The same as a spreadsheet file. */
export async function servicesCsv(ctx, q) { const r = await serviceReport(ctx, q), p = n => Number((n / 100).toFixed(2)); return Csv.write([['company', 'service', 'how many', 'money', 'shop share', 'owed to company'], ...r.list.map(x => [x.company, x.label, x.count, p(x.amount), p(x.share), p(x.owed)])]); }
