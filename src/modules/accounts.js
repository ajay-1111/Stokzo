// Figures for the accountant: a balanced journal for each day, files to download, tax totals, and sending days to Xero or QuickBooks.
import { randomBytes } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { date, text } from '../shared/Validator.js';
import { addDays, daysBetween, local, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { claim } from '../shared/Guard.js';
import { Csv } from '../shared/Csv.js';
import { integration, saveSecret, secret, settings } from './settings.js';
import { overheads } from './money.js';

/** Each line of a journal, in words. The owner matches each to a code in their own accounts. */
export const ACCOUNTS = { sales_20: 'Sales, standard rate VAT', sales_5: 'Sales, reduced rate VAT', sales_0: 'Sales, no VAT', vat: 'VAT on sales', cash: 'Cash taken', card: 'Card takings', app: 'Owed by delivery apps', gifts: 'Gift cards not spent yet', tabs: 'Owed by customers on tabs', services: 'Owed to lottery and PayPoint', deposits: 'Bottle deposits', till_difference: 'Till differences' };
/** One day's journal. Debits always equal credits: what was paid is what was sold, plus money held for others. */
async function dayJournal(db, zone, day, codes) {
  const sum = Object.fromEntries(Object.keys(ACCOUNTS).map(k => [k, 0])), add = (k, n) => { sum[k] = (sum[k] ?? 0) + Number(n); }; // above zero is a debit
  for (const p of await db.all('SELECT p.method,SUM(p.amount) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.local_date=? GROUP BY 1', day)) add({ cash: 'cash', card: 'card', card_unlinked: 'card', app: 'app', gift: 'gifts', tab: 'tabs' }[p.method], p.t);
  for (const l of await db.all('SELECT l.vat_rate r,SUM(l.line_total-l.vat) net,SUM(l.vat) vat FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE s.local_date=? GROUP BY 1', day)) { add(`sales_${l.r}`, -l.net); add('vat', -l.vat); }
  for (const x of await db.all('SELECT x.kind,SUM(x.amount) t FROM sale_extras x JOIN sales s ON s.id=x.sale_id WHERE s.local_date=? GROUP BY 1', day)) add({ gift: 'gifts', service: 'services', deposit: 'deposits', tab: 'tabs' }[x.kind], -x.t);
  const over = (await db.get('SELECT COALESCE(SUM(counted-expected),0) t FROM shifts WHERE (closed_at AT TIME ZONE ?)::date=?', zone, day)).t; add('cash', over); add('till_difference', -over);
  return Object.entries(sum).filter(([, n]) => n).map(([key, n]) => ({ key, label: ACCOUNTS[key] ?? key, code: codes[key] ?? '', debit: Math.max(0, n), credit: Math.max(0, -n) }));
}
/** Check the dates, and list the days. */
function daysOf(q) { const from = date(q.from, 'From'), to = date(q.to, 'To'); if (from > to || daysBetween(from, to) > 370) fail('invalid', 'Choose up to a year'); return Array.from({ length: daysBetween(from, to) }, (_, i) => addDays(from, i)); }
/** What the Accountant page shows. */
export async function accountsView(ctx, _, __, q) {
  const { db, shop } = ctx, s = await settings(db, shop.id), codes = s.codes, days = daysOf(q), from = days[0], to = days.at(-1), i = await integration(db, shop.id, 'accounts'), linked = !!await secret(db, shop.id, 'accounts:linked'), sent = new Set((await db.all(`SELECT DISTINCT entity FROM audit_log WHERE action='accounts_sent'`)).map(r => r.entity));
  const t = await db.get('SELECT COALESCE(SUM(l.line_total-l.vat),0) net,COALESCE(SUM(l.vat),0) vat,COALESCE(SUM(COALESCE(l.cost,f.cost)),0) cost FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id WHERE s.local_date BETWEEN ? AND ?', from, to), wages = (await db.get(`SELECT COALESCE(SUM(gross),0) t FROM payslips WHERE status='issued' AND pay_date BETWEEN ? AND ?`, from, to)).t;
  const kinds = await db.all('SELECT category,SUM(amount-vat) net,SUM(vat) vat FROM bills WHERE removed_at IS NULL AND bill_date BETWEEN ? AND ? GROUP BY 1 ORDER BY 2 DESC', from, to), other = await overheads(db, from, to);
  return { from, to, accounts: ACCOUNTS, codes, provider: i.provider, title: i.plugin.title, linked, label: i.label ?? '', sent: days.filter(d => sent.has(d)).length, days: days.length, turnover: Number(t.net), vatOut: Number(t.vat), cost: Number(t.cost), wages, bills: kinds.map(k => ({ name: config.bills.categories[k.category] ?? k.category, net: Number(k.net), vat: Number(k.vat) })), vatIn: kinds.reduce((n, k) => n + Number(k.vat), 0), profit: Number(t.net) - Number(t.cost) - wages - other };
}
/** Every day's journal as one file, or the totals for a tax return. */
export async function accountsFile(ctx, _, __, q) {
  const { db, shop, user } = ctx, pounds = n => Number((n / 100).toFixed(2)), out = []; if (q.what === 'tax') { const v = await accountsView(ctx, _, __, q); out.push(['what', 'amount without VAT', 'VAT'], ['Sales', pounds(v.turnover), pounds(v.vatOut)], ['Cost of the goods sold', pounds(v.cost), ''], ['Wages before tax', pounds(v.wages), ''], ...v.bills.map(b => [b.name, pounds(b.net), pounds(b.vat)]), ['Profit before tax, for guidance', pounds(v.profit), '']); }
  else { const { codes } = await settings(db, shop.id); out.push(['date', 'account code', 'account', 'debit', 'credit', 'narration']); for (const d of daysOf(q)) for (const l of await dayJournal(db, shop.timezone, d, codes)) out.push([d, l.code, l.label, pounds(l.debit), pounds(l.credit), `Takings ${d}`]); }
  await audit(db, shop.id, user.id, 'accounts_downloaded', q.what === 'tax' ? 'tax' : 'journal', { from: q.from, to: q.to }); return { raw: Csv.write(out), type: 'text/csv; charset=utf-8', name: `${q.what === 'tax' ? 'tax' : 'journal'}-${q.from}-to-${q.to}.csv` };
}

/** Begin signing in to the accounts package. Returns the address to open. */
export async function connectAccounts({ db, shop, user, appUrl }) { const i = await integration(db, shop.id, 'accounts'), state = randomBytes(24).toString('base64url'); await saveSecret(db, shop.id, 'accounts:state', JSON.stringify({ state, user: user.id, until: Date.now() + 9e5 })); return { url: i.plugin.link(i.options, `${appUrl}/`, state) }; }
/** Finish signing in, after the owner agreed. */
export async function finishAccounts({ db, shop, user, appUrl, http }, b) {
  const kept = JSON.parse(await secret(db, shop.id, 'accounts:state') ?? '{}'); if (!kept.state || kept.state !== b.state || kept.user !== user.id || kept.until < Date.now()) fail('accounts', 'That sign-in has run out. Start again.', 409); await saveSecret(db, shop.id, 'accounts:state', '{}');
  const i = await integration(db, shop.id, 'accounts'); let t; try { t = await i.plugin.finish({ ...i.options, http }, { code: text(b.code, 'Code', { max: 3000 }), back: `${appUrl}/`, company: b.company }); } catch (e) { fail('accounts', e.message, 409); } await saveSecret(db, shop.id, 'accounts:linked', JSON.stringify(t)); await audit(db, shop.id, user.id, 'accounts_connected', i.provider); return { label: t.label };
}
/** Send some days. A day that has gone is never sent again. */
export async function sendAccounts(ctx, b) {
  const { db, shop, user, http } = ctx, days = daysOf(b).filter(d => d < local(shop.timezone).date), { codes } = await settings(db, shop.id), i = await integration(db, shop.id, 'accounts');
  const r = await claim(db, `accounts:${shop.id}`, 300, async () => {
    let t = JSON.parse(await secret(db, shop.id, 'accounts:linked') ?? 'null') ?? fail('off', `Connect ${i.plugin.title} first`, 409), sent = 0; const o = { ...i.options, http }, gone = new Set((await db.all(`SELECT entity FROM audit_log WHERE action='accounts_sent'`)).map(x => x.entity));
    for (const day of days) {
      if (gone.has(day)) continue; const lines = await dayJournal(db, shop.timezone, day, codes); if (!lines.length) continue; const bare = lines.find(l => !l.code); if (bare) fail('codes', `Choose an account code for "${bare.label}" first`, 409);
      try { if (t.until < Date.now()) { t = { ...t, ...await i.plugin.renew(o, t) }; await saveSecret(db, shop.id, 'accounts:linked', JSON.stringify(t)); } await i.plugin.send(o, t, { day, lines, title: `${shop.name}, ${niceDay(day)}`, key: `stokzo-${shop.id}-${day}` }); } catch (e) { fail('accounts', `${day}: ${e.message}`, 409); }
      await audit(db, shop.id, user?.id ?? null, 'accounts_sent', day, { to: i.provider }); sent++;
    } return sent;
  }); return r ? { sent: r.value } : fail('busy', 'These days are already being sent', 409);
}
/** Once a day, send yesterday if the owner has asked for that. */
export async function sendYesterday(ctx) { const { db, shop } = ctx, s = await settings(db, shop.id), day = addDays(local(shop.timezone).date, -1); if (s.codes.auto && await secret(db, shop.id, 'accounts:linked')) await sendAccounts(ctx, { from: day, to: day }); }
