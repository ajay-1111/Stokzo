// A claim for the insurer after a theft, a power cut or water damage: what was lost, what it cost, and the records that prove it.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { gbp } from '../shared/Money.js';
import { date, oneOf, text } from '../shared/Validator.js';
import { local, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { amountText } from '../../shared/rules.js';
import { costOf } from './stock.js';
import { pagesOf } from './inspection.js';

/** Each kind of claim: its name, and which write-offs belong to it. */
export const CLAIMS = { theft: ['Theft or robbery', ['theft', 'breakage']], power: ['Power cut or broken fridge', ['expired', 'breakage']], water: ['Water, fire or other damage', ['breakage', 'expired']] };
/** Everything lost in some days, at what it cost. */
async function lost(db, shop, reasons, from, to) {
  const rows = await db.all(`SELECT p.id,p.name,p.cost,p.sold_by,c.name AS category,m.reason,SUM(-m.qty)::int AS qty,MIN(m.at) AS at,(SELECT COALESCE(SUM(x.qty),0) FROM stock_movements x WHERE x.product_id=p.id AND x.at<MIN(m.at))::int AS had,(SELECT MAX(x.at) FROM stock_movements x WHERE x.product_id=p.id AND x.reason='delivery' AND x.at<MIN(m.at)) AS bought FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN categories c ON c.id=p.category_id WHERE m.reason=ANY(?) AND m.qty<0 AND (m.at AT TIME ZONE ?)::date BETWEEN ? AND ? GROUP BY p.id,c.name,m.reason ORDER BY p.name`, reasons, shop.timezone, from, to);
  return rows.map(r => ({ ...r, value: costOf(r.cost, r.qty, r.sold_by) }));
}
/** Check the dates and the kind. */
function asked(q) { const from = date(q.from, 'From'), to = date(q.to, 'To'), kind = oneOf(q.kind, 'Kind', Object.keys(CLAIMS)); if (from > to) fail('invalid', 'Check the dates'); return { from, to, kind }; }
/** A look before making the file. */
export async function claimView({ db, shop }, b, _, q) { const a = asked(q), items = await lost(db, shop, CLAIMS[a.kind][1], a.from, a.to); return { ...a, kinds: Object.entries(CLAIMS).map(([k, [t]]) => [k, t]), items: items.map(({ cost, ...i }) => i), total: items.reduce((t, i) => t + i.value, 0) }; }
/** The file. It comes from records that cannot be edited afterwards, and says so. */
export async function claimPack({ db, shop, user }, b, _, q) {
  const { from, to, kind } = asked(q), items = await lost(db, shop, CLAIMS[kind][1], from, to), total = items.reduce((t, i) => t + i.value, 0), at = t => { const l = local(shop.timezone, new Date(t)); return `${l.date} ${l.time}`; }, open = v => v && db.vault.unlock(v, 'log'), crime = text(q.crime, 'Crime reference', { max: 60, optional: true }), words = text(q.words, 'What happened', { max: 1500, optional: true }), policy = text(q.policy, 'Policy number', { max: 60, optional: true });
  const incidents = await db.all(`SELECT e.detail,e.note,e.at FROM log_entries e WHERE e.kind='incident' AND (e.at AT TIME ZONE ?)::date BETWEEN ? AND ? ORDER BY e.id`, shop.timezone, from, to), fridges = kind === 'theft' ? [] : await db.all(`SELECT i.name,i.low::float8,i.high::float8,MIN(r.value)::float8 AS least,MAX(r.value)::float8 AS most,COUNT(*) AS n,COUNT(*) FILTER (WHERE r.value>i.high OR r.value<i.low) AS bad,MIN(r.at) FILTER (WHERE r.value>i.high OR r.value<i.low) AS first,MAX(r.at) FILTER (WHERE r.value>i.high OR r.value<i.low) AS last FROM sensor_readings r JOIN check_items i ON i.id=r.item_id WHERE (r.at AT TIME ZONE ?)::date BETWEEN ? AND ? GROUP BY i.id ORDER BY i.name`, shop.timezone, from, to), checks = kind === 'theft' ? [] : await db.all('SELECT day,name,value::float8,ok,note FROM check_results WHERE value IS NOT NULL AND day BETWEEN ? AND ? ORDER BY id', from, to);
  const today = local(shop.timezone), raw = pagesOf(`Insurance claim: ${shop.name}`, [
    ['About this claim', [CLAIMS[kind][0], `${niceDay(from)} to ${niceDay(to)}`, ...(policy ? [`Policy number: ${policy}`] : []), ...(crime ? [`Crime reference: ${crime}`] : []), `Stock lost, at what it cost: ${gbp(total)}`, ...(words ? [words] : [])]],
    ['What was lost', items.map(i => `${amountText(i.qty, i.sold_by)} x ${i.name} at ${gbp(i.cost)}${i.sold_by === 'weight' ? ' a kg' : ''}: ${gbp(i.value)}. Written off as ${i.reason.replaceAll('_', ' ')} ${at(i.at)}. The records showed ${amountText(i.had, i.sold_by)} before${i.bought ? `, last delivered ${at(i.bought).slice(0, 10)}` : ''}.`), 'Nothing has been written off in these dates. Write off what was lost in Stock first.'],
    ['Incidents written down', incidents.map(e => `${at(e.at)}  ${open(e.detail)}${e.note ? `. ${open(e.note)}` : ''}`), 'None in these dates.'], ...(kind === 'theft' ? [] : [['Fridge and freezer readings', [...fridges.map(f => `${f.name}: ${f.n} readings from ${f.least} to ${f.most} C. It should be ${f.low ?? 'any'} to ${f.high ?? 'any'} C.${f.bad ? ` Outside that ${f.bad} times, from ${at(f.first)} to ${at(f.last)}.` : ' Always inside that.'}`), ...checks.map(c => `${c.day}  ${c.name}: ${c.value} C, read by a person${c.note ? `. ${c.note}` : ''}`)], 'No readings in these dates.']]),
    ['How this was made', [`Made ${niceDay(today.date)} at ${today.time} by ${user.name}.`, 'Costs are what the shop last paid, without VAT. Stock, sales and readings are kept in records that nobody can edit afterwards. The shop can prove that in Records.', 'Keep supplier invoices with this file. Your insurer may ask for them.']]], `${shop.name}. Made by ${config.app.title}`);
  await audit(db, shop.id, user.id, 'claim_pack', `${from} to ${to}`, { kind, total }); return { raw, type: 'application/pdf', name: `insurance-claim-${from}-to-${to}.pdf` };
}
