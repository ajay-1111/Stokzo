// The everyday screens: the employee's home, stock, the owner's live view, reports and manual sales.
import { useState } from 'react';
import { api, refreshProducts } from '../lib/api.js';
import { S, amountOf, can, daysAgo, greeting, level, rank, refresh, shopHour, today } from '../lib/store.js';
import { clockTime, day, gbp, hm, many, when } from '../lib/format.js';
import { counterArt, storeArt } from '../art.js';
import { Art, Bit, inSvg } from '../ui/Art.jsx';
import { find as findIn } from '../../../shared/search.js';
import { Act, Buttons, Field, Named, NamedBy, Nothing, Panel, Progress, Roll, Table, Top, Tube } from '../ui/controls.jsx';
import { VIEWS } from './views.js';
import { loaded } from './loaded.jsx';

/** Paid minutes in the last seven days. */
export const weekMinutes = hours => hours.filter(x => x.minutes != null && Date.parse(x.startedAt) > Date.now() - 7 * 864e5).reduce((t, x) => t + x.minutes, 0);

/** The employee's start page. */
export const Home = loaded(async () => { await refreshProducts(); const full = S.me.user.auth === 'password', [hours, slips] = await Promise.all([api('/my/hours'), full ? api('/my/payslips') : []]); return { hours, slips, full }; }, ({ hours, slips, full }) => {
  const open = hours.find(x => !x.endedAt), low = S.products.filter(p => p.low).slice(0, 6);
  const steps = [[S.me.clockedIn, S.me.clockedIn ? 'Clocked in' : 'Clock in', 'clock'], can('sell') && [!!S.me.shift, S.me.shift ? 'Till ready' : 'Open the till', 'go', { view: 'till' }], [!low.length, low.length ? 'Check what is running low' : 'Shelves look good', 'go', { view: 'stock' }]].filter(Boolean), left = steps.filter(x => !x[0]).length;
  const quick = [can('sell') && ['go', 'till', 'Open the till', S.me.shift ? 'Your shift is running' : 'Count the drawer to start', { view: 'till' }], can('deliver') && ['receive', 'van', 'Book in delivery', 'Add new stock'], can('adjust') && ['adjust', 'count', 'Count or write off', 'Correct a stock level'], ['empty', 'empty', 'Shelf is empty', 'Tell the owner']].filter(Boolean);
  return <><section className="lead hello"><div><h1>{greeting()}</h1><p>{open ? `Clocked in since ${clockTime(open.startedAt)}` : 'You are not clocked in'}</p><Act act="clock">{S.me.clockedIn ? 'Clock out' : 'Clock in'}</Act></div><Art svg={counterArt()} /></section>
    <div className="quick">{quick.map(([a, pic, title, line, d]) => <Act key={title} act={a} {...d}><Bit name={pic} /><span><b>{title}</b>{line}</span></Act>)}</div>
    <section className="panel steps"><div><h2>{left ? 'Get your shift going' : 'All set. Have a good shift.'}</h2><Progress done={steps.length - left} all={steps.length} /></div><ul>{steps.map(([ok, t, a, d]) => <li key={t} className={ok ? 'ok' : ''}>{ok ? <span>{t}</span> : <Act act={a} {...d}>{t}</Act>}</li>)}</ul>{!left && <Bit name="done" />}</section>
    <div className="cols"><Panel tint title="My last 7 days"><div className="big">{hm(weekMinutes(hours))}</div><p>Paid time, after breaks</p><Act act="go" view="mine">See my hours</Act></Panel>
      <Panel title="Running low"><Table heads={['Product', '#Left']} rows={low.map(p => [<Named p={p} />, <><Tube low full={level(p)} />{amountOf(p, p.stock)}</>])} none="Nothing is running low." pic="done" /></Panel>
      <Panel title="Latest payslip">{!full ? <Nothing pic="slip">Sign in with your password to see your pay.</Nothing> : slips[0] ? <><div className="big">{gbp(slips[0].net)}</div><p>{slips[0].before_tax ? 'Before tax. ' : ''}Paid {slips[0].pay_date}</p><a href={`/api/payslips/${slips[0].id}.pdf`} download>Download payslip</a></> : <Nothing pic="slip">Your payslips will appear here.</Nothing>}</Panel></div></>;
});

/** Stock, and what to order. */
export const Stock = loaded(async () => { await refreshProducts(); const [order, exp] = await Promise.all([rank(S.me.user) > 1 ? api('/stock/order') : {}, api('/stock/expiring')]); return { order, exp }; }, ({ order, exp }) => {
  const manager = rank(S.me.user) > 1, low = S.products.filter(p => p.low).length, groups = Object.entries(order);
  return <><Top title="Stock" pic="stock" line={`${many(S.products.length, 'product')}. ${low ? `${low} running low` : 'Nothing is running low'}${exp.length ? `, and ${many(exp.length, 'batch', 'batches')} to sell or clear soon` : ''}.`}>{can('deliver') && <Act act="receive" look="go">Book in delivery</Act>}{can('adjust') && <Act act="adjust">Count or write off</Act>}<Act act="empty">Shelf is empty</Act><Act act="undoList">Undo a change</Act>{manager && <><Act act="product">Add product</Act><Act act="importFile">Import price file</Act><Act act="supplier">Add supplier</Act></>}</Top>
    {manager && <Panel title="What to order now">{groups.length ? <>{groups.map(([s, items]) => <div key={s}><h3>{s}</h3><Table heads={['Product', '#Left', '#Sold a day', '#Order', '#Cost']} rows={items.map(i => [<NamedBy name={i.name} />, amountOf(i, i.stock), amountOf(i, i.perDay), i.suggest ? <><b>{amountOf(i, i.suggest)}</b> ({many(i.cases, 'case')} of {amountOf(i, i.caseSize)})</> : 'None', gbp(i.cost)])} /></div>)}<Buttons><Act act="orderAuto" look="go">Make these orders</Act><Act act="copyOrder">Copy list</Act><Act act="orderFile">Download list</Act></Buttons></> : <Nothing pic="done">Nothing is running low. The shelves look good.</Nothing>}</Panel>}
    {exp.length > 0 && <Panel title="Expiring soon"><Table heads={['Product', 'Date', '#Booked in', '']} rows={exp.map(e => [<NamedBy name={e.name} />, e.expires_on, amountOf(e, e.qty), <Act act="clearBatch" id={e.id}>Dealt with</Act>])} /></Panel>}
    <Finds /></>;
});
/** Every product, with a search box that forgives spelling. */
function Finds() {
  const manager = rank(S.me.user) > 1, [q, set] = useState(''), { items, guessed } = findIn(q, S.products, { read: p => `${p.name} ${p.category} ${p.supplier ?? ''}`, codes: p => p.codes });
  return <Panel title="All products"><Field label="Search by name, category, supplier or barcode" name="find" type="search" onChange={e => set(e.target.value)} />{guessed && <p className="guess" role="status">Nothing is spelled exactly like that. Did you mean one of these?</p>}<Table key={q} heads={['Product', 'Category', '#Price', ...(manager ? ['#Cost'] : []), '#In stock', '#Reorder at']} rows={items.map(p => [<Named p={p}>{manager ? <Act act="product" id={p.id} look="plain">{p.name}</Act> : p.name}</Named>, p.category, <>{gbp(p.price)}{p.soldBy === 'weight' && ' a kg'}</>, ...(manager ? [p.cost == null ? '' : gbp(p.cost)] : []), <>{p.low && <span className="tag">Low</span>} <Tube low={p.low} full={level(p)} />{amountOf(p, p.stock)}</>, amountOf(p, p.reorderAt)])} none={q ? 'Nothing matches.' : 'No products yet. Add the first one.'} pic="empty" /></Panel>;
}

/** A fine line of takings by hour. Point at an hour to read it. */
const HourChart = ({ hours, max, now }) => <div className="chart" role="img" aria-label={`Sales by hour: ${hours.filter(x => x.s).map(x => `${x.h}:00 ${gbp(x.s)}`).join(', ') || 'none yet'}`}><div className="bars" aria-hidden="true">{hours.map(x => <i key={x.h} style={{ '--v': `${x.s > 0 ? Math.max(2, Math.round(x.s / max * 100)) : 0}%` }} />)}</div><div className="hours" aria-hidden="true">{hours.map(x => <span key={x.h} className={x.h === now ? 'now' : ''}>{x.h}<em>{gbp(x.s)}</em></span>)}</div></div>;
/** Which picture goes with a piece of advice. */
const HINT = { stock: 'empty', reports: 'chart', setup: 'scanner', fix: 'scanner', team: 'people', log: 'shield' };
/** Whole pounds, because a forecast is never exact to the penny. */
const about = p => `£${Math.round(p / 100).toLocaleString('en-GB')}`;
/** Tips and the week ahead, from the advice service. If it is resting, the rest of the screen carries on. */
function Advice({ on, advice, open }) {
  if (!on) return null;
  if (!advice) return <p className="muted">Advice is not available right now. Sales and stock are not affected.</p>;
  const { days, off } = advice.forecast, known = days.some(x => x.expected != null);
  return <>{advice.tips.length > 0 && <Panel title="Worth knowing"><ul className="know">{advice.tips.map(i => <li key={i.title} className={i.level}><Act act="go" view={open(i.view)}><Bit name={HINT[i.view] ?? 'chart'} /><span><b>{i.title}</b><span>{i.why}</span></span></Act></li>)}</ul></Panel>}
    {known && <Panel title="The week ahead"><Table heads={['Day', '#Expect', '#Range']} rows={days.map(x => [<span className="line">{day(x.date)}</span>, x.expected != null ? about(x.expected) : x.quiet ? 'Holiday' : 'Too new', x.expected == null ? '' : `${about(x.low)} to ${about(x.high)}`])} /><p className="muted under">The average of the same weekday in recent weeks, with the lowest and highest{off != null && `. Lately it has been about ${off}% out`}. Weather and events are not included.</p></Panel>}</>;
}
/** The owner's live view of today. */
export const Dashboard = loaded(async () => { const d = await api('/dashboard'), was = S.lastSales ?? 0; S.lastSales = d.sales; return { d, was }; }, ({ d, was }) => {
  const max = Math.max(1, ...d.hours.map(h => h.sales)), diff = d.lastWeek ? Math.round(((d.sales - d.lastWeek) / d.lastWeek) * 100) : null, from = Math.min(8, ...d.hours.map(h => h.hour)), to = Math.max(22, ...d.hours.map(h => h.hour)), low = Object.values(d.order).flat(), on = d.working.length;
  const hours = Array.from({ length: to - from + 1 }, (_, i) => ({ h: from + i, s: Math.max(0, d.hours.find(x => x.hour === from + i)?.sales ?? 0) })), open = v => (VIEWS[v.split('/')[0]]?.[1](S.me.user) ? v : 'dashboard');
  return <><section className="scene"><div><h2>{greeting()}</h2><p>{on ? `${on === 1 ? `${d.working[0].name.split(' ')[0]} is` : `${on} people are`} working now` : 'Nobody is clocked in'}{low.length ? `, and ${low.length} product${low.length === 1 ? ' is' : 's are'} running low.` : '.'}</p><Buttons><Act act="go" view="till" look="go">Open the till</Act><Act act="go" view="manage">Edit everything</Act><Act act="go" view="stock">{low.length ? 'See what to order' : 'See stock'}</Act></Buttons></div><Art svg={storeArt({ lit: on > 0, name: inSvg(S.me.shop.name.replace(/ *\(.*\)/, '').slice(0, 30)) })} /></section>
    <section className="today" aria-label="Takings today"><div><div className="lead"><h1><Roll value={d.sales} from={was} /></h1><p>taken today{diff != null && <>, <b className={diff < 0 ? 'down' : ''}>{diff === 0 ? 'level with' : `${Math.abs(diff)}% ${diff > 0 ? 'up on' : 'down on'}`}</b> {gbp(d.lastWeek)} this time last week</>}</p></div>
      <dl><div><dt>Gross profit</dt><dd>{gbp(d.profit)}</dd></div><div><dt>VAT in sales</dt><dd>{gbp(d.vat)}</dd></div><div><dt>Sales</dt><dd>{d.transactions}</dd></div></dl></div><HourChart hours={hours} max={max} now={shopHour()} /></section>
    {d.help.map(h => <div key={h.at} className="panel alarm" role="alert"><h2>{h.name} may need help</h2><p>They used their help PIN at {when(h.at)}. Call the shop, look at the cameras, and call 999 if you are worried.</p></div>)}
    {d.unmatched ? <p>Profit leaves out {gbp(d.unmatched)} of manual sales until you match them.</p> : null}
    <Advice on={d.adviceOn} advice={d.advice} open={open} />
    <div className="cols"><Panel title="Needs your attention">{d.attention.length ? <ul className="todo">{d.attention.map(a => <li key={a.text}><Act act="go" view={open(a.view)}><span>{a.text[0].toUpperCase() + a.text.slice(1)}</span><b>{a.count}</b></Act></li>)}</ul> : <Nothing pic="shield">All clear. Nothing needs you right now.</Nothing>}</Panel>
      <Panel title="Where did my money go?"><div className="big">{gbp(d.lost.total)}</div><p>lost in the last 7 days{d.lost.before > 0 && `, ${gbp(d.lost.before)} the week before`}. {d.lost.top ? `Mostly: ${d.lost.top.label.toLowerCase()}.` : 'Nothing written down.'}</p><Act act="go" view={open('money/lost')}>See where</Act></Panel>
      <Panel title="Best sellers today"><Table heads={['Product', '#Sold', '#Taken']} rows={d.top.map(t => [<NamedBy name={t.name} />, t.qty, gbp(t.sales)])} none="No sales yet today." pic="till" /></Panel>
      <Panel title="Running low"><Table heads={['Product', '#Left', '#Order']} rows={low.slice(0, 8).map(i => [<NamedBy name={i.name} />, amountOf(i, i.stock), amountOf(i, i.suggest)])} none="Nothing is running low." pic="done" />{low.length > 8 && <p>{low.length - 8} more in Stock.</p>}</Panel>
      <Panel title="Working now"><Table heads={['Name', 'Since']} rows={d.working.map(w => [w.name, when(w.since)])} none="Nobody is clocked in." pic="hours" /></Panel>
      <Panel title="Cash that should be in drawers"><Table heads={['Shift', '#Expected']} rows={d.drawers.map(s => [`${s.name}, since ${when(s.openedAt)}`, gbp(s.expected)])} none="No shift is open." pic="cash" /></Panel></div></>;
});

/** Every way to group a report. */
const GROUPS = [['day', 'By day'], ['week', 'By week'], ['month', 'By month'], ['year', 'By year'], ['hour', 'By hour of day'], ['category', 'By category'], ['product', 'By product'], ['staff', 'By person'], ['payment', 'By payment type']];
/** The dates and grouping at the top of a report. */
function ReportForm({ q }) {
  const [now, set] = useState(q), put = k => e => set({ ...now, [k]: e.target.value });
  return <form id="rep" className="bar" onSubmit={e => { e.preventDefault(); S.report = now; refresh(); }}>{[['From', 'from'], ['To', 'to']].map(([t, k]) => <label className="field" key={k}><span>{t}</span><input type="date" name={k} value={now[k]} onChange={put(k)} required /></label>)}<label className="field"><span>Show</span><select name="group" value={now.group} onChange={put('group')}>{GROUPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label><button className="go">Show report</button></form>;
}
/** Sales by any grouping. */
export const Reports = loaded(async () => { const q = (S.report ??= { from: daysAgo(27), to: today(), group: 'day' }); return { q, r: await api('/reports?' + new URLSearchParams(q)) }; }, ({ q, r }) => {
  const t = r.totals, best = [...r.rows].sort((a, b) => b.sales - a.sales)[0], says = { day: 'Best day', week: 'Best week', month: 'Best month', year: 'Best year', hour: 'Busiest hour', category: 'Top category', product: 'Top seller' }[q.group];
  const label = x => (q.group === 'day' ? new Date(`${x}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : x);
  return <><Top title="Sales and revenue" pic="reports" line={best && says ? `${says}: ${label(best.label)}, ${gbp(best.sales)}.` : 'Choose dates to see where the money comes from.'} /><ReportForm q={q} />
    <section className="panel takings"><div className="main"><b>{gbp(t.sales)}</b>revenue including VAT</div><div><b>{gbp(t.sales - t.vat)}</b>before VAT</div><div><b>{gbp(t.vat)}</b>VAT in sales</div><div><b>{gbp(t.profit)}</b>gross profit</div><div><b>{gbp(t.wages)}</b>gross pay on payslips</div><div><b>{gbp(t.waste)}</b>written off</div><div><b>{gbp(t.bills)}</b>bills, without VAT</div><div><b>{gbp(t.left)}</b>left after all of those</div></section>
    <p>Before rent, bills, employer costs and card fees.{t.unmatched ? ` Profit leaves out ${gbp(t.unmatched)} of manual sales with no cost yet.` : ''}</p>
    <section className="panel"><div className="bar"><h2>{GROUPS.find(o => o[0] === q.group)[1]}</h2><a href={`/api/reports?${new URLSearchParams({ ...q, format: 'csv' })}`} download>Download spreadsheet (CSV)</a></div>
      {q.group === 'payment' ? <Table heads={['Paid by', '#Payments', '#Taken']} rows={r.rows.map(x => [x.label, x.count, gbp(x.sales)])} none="No sales in these dates." pic="chart" /> : <Table heads={['', '#Items', '#Revenue', '#VAT', '#Gross profit']} rows={r.rows.map(x => [q.group === 'product' ? <NamedBy name={x.label} /> : label(x.label), x.items, gbp(x.sales), gbp(x.vat), gbp(x.profit)])} none="No sales in these dates." pic="chart" />}</section></>;
});
/** Manual sales waiting to be matched. */
export const Fix = loaded(async () => ({ list: await api('/manual') }), ({ list }) => <><Top title="Manual sales to match" pic="match" line={list.length ? `${many(list.length, 'sale')} to match. Each match corrects your stock and profit, and teaches the till any new barcode.` : 'When something is sold without a scan, match it to its product here.'} />
  <Panel><Table heads={['When', 'Sold as', '#Price', 'Why', '']} rows={list.map(l => [<>{when(l.created_at)}<br /><span className="muted">{l.seller}</span></>, <>{l.qty} x {l.name}<br /><span className="muted">{l.category}{l.barcode && `, ${l.barcode}`}</span></>, gbp(l.unit_price), (S.me.rules.reasons[l.manual_reason] ?? l.manual_reason) + (l.note ? `: ${l.note}` : ''), <Act act="match" id={l.id} look="go">Match</Act>])} none="All matched. Your stock figures are up to date." pic="done" /></Panel></>);
