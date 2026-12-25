// Orders and offers, the rota, several shops, and privacy.
import { api, refreshProducts } from '../lib/api.js';
import { S, amountOf, rank, today } from '../lib/store.js';
import { clockTime, day, gbp, many, mondayOf, shiftDate, when } from '../lib/format.js';
import { Act, Buttons, Panel, Table, Top } from '../ui/controls.jsx';
import { loaded } from './loaded.jsx';

/** Words shown for codes. */
export const WORDS = { draft: 'Not sent', sent: 'Sent', part: 'Part arrived', received: 'Arrived', cancelled: 'Cancelled', returned: 'Taken back', access: 'Copy of data', erase: 'Delete data', correct: 'Fix data', object: 'Stop using data', complaint: 'Complaint', breach: 'Data breach', england: 'England', wales: 'Wales', scotland: 'Scotland', northern_ireland: 'Northern Ireland' };
/** The start of a list of products, short enough for one or two lines. */
const short = lines => lines.map(l => `${amountOf(l, l.qty)} ${l.name}`).join(', ').slice(0, 90);
/** The date at the shop. */
export const dateAt = t => new Intl.DateTimeFormat('en-CA', { timeZone: S.me.shop.timezone }).format(new Date(t));

/** Orders to suppliers, moves between shops, and offers. */
export const Orders = loaded(async () => { await refreshProducts(); const [orders, moves, deals] = await Promise.all([api('/orders'), S.me.shops.length > 1 ? api('/transfers') : [], api('/deals')]); return { orders, moves, deals }; }, ({ orders, moves, deals }) => {
  const more = S.me.shops.length > 1, open = orders.filter(o => ['sent', 'part'].includes(o.status)).length, waiting = moves.filter(m => m.incoming && m.status === 'sent').length;
  return <><Top title="Orders and offers" pic="van" line={`${open ? `${many(open, 'order')} on the way` : 'No orders on the way'}${waiting ? `, and ${many(waiting, 'box', 'boxes')} from your other shops to accept` : ''}.`}><Act act="orderAuto" look="go">Order what is low</Act><Act act="orderNew">New order</Act><Act act="deal">Add an offer</Act>{more && <Act act="moveNew">Send stock to a shop</Act>}</Top>
    <Panel title="Orders to suppliers"><Table heads={['Order', '#Cost', 'Status']} rows={orders.map(o => [<><b>{o.supplier ?? 'No supplier'}</b><br /><span className="muted">Order {o.id}, {when(o.created_at)}<br />{short(o.lines)}</span></>, gbp(o.total), <><span className={o.status === 'draft' || o.status === 'part' ? 'tag' : ''}>{WORDS[o.status]}</span><Buttons>{o.status === 'draft' && <Act act="orderSend" id={o.id} look="go">Send</Act>}{['sent', 'part'].includes(o.status) && <Act act="orderIn" id={o.id} look="go">Book in</Act>}{['draft', 'sent'].includes(o.status) && <Act act="orderStop" id={o.id} look="plain">Cancel</Act>}</Buttons></>])} none="No orders yet. Start with what is running low." pic="van" /></Panel>
    {more && <Panel title="Stock between your shops"><Table heads={['Move', 'What', 'Status']} rows={moves.map(m => [<><b>{m.from} to {m.to}</b><br /><span className="muted">{when(m.sent_at)}</span></>, short(m.lines), <>{WORDS[m.status]}{m.status === 'sent' && <Buttons><Act act="moveDone" id={m.id} look={m.incoming ? 'go' : 'plain'}>{m.incoming ? 'Accept' : 'Take back'}</Act></Buttons>}</>])} none="Nothing has moved between your shops yet." pic="count" /></Panel>}
    <Panel title="Offers across products"><Table heads={['Offer', '#Price', 'Dates', '']} rows={deals.map(d => [<><b>{d.name}</b><br /><span className="muted">{(d.products ?? '').slice(0, 90)}</span></>, `${d.qty} for ${gbp(d.price)}`, d.active ? `${d.startsOn ? day(d.startsOn) : 'Now'} to ${d.endsOn ? day(d.endsOn) : 'when you stop it'}` : 'Stopped', <Act act="deal" id={d.id} look="plain">Change</Act>])} none={'No offers yet. Try "any 3 for £5" on snacks or mixers.'} pic="basket" /></Panel></>;
});
/** One shift on the rota. Managers can press it to change it. */
function Shift({ s, manager }) {
  const look = 'on' + (s.userId === S.me.user.id ? ' me' : ''), words = <><b>{s.name}</b><span>{clockTime(s.startsAt)} to {clockTime(s.endsAt)}</span>{s.note && <small>{s.note}</small>}</>;
  return manager ? <Act act="shift" id={s.id} look={look}>{words}</Act> : <div className={look}>{words}</div>;
}
/** One week of shifts, and who is on holiday. */
export const Rota = loaded(async () => { const from = (S.week ??= mondayOf(today())), [w, leave] = await Promise.all([api(`/rota?from=${from}`), rank(S.me.user) > 1 ? api('/leave') : []]); return { ...w, leave, from }; }, ({ shifts, away, leave, from }) => {
  const manager = rank(S.me.user) > 1, asked = leave.filter(l => l.status === 'asked'), mine = shifts.filter(s => s.userId === S.me.user.id).length, hours = shifts.reduce((t, s) => t + (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 36e5, 0);
  return <><Top title="Rota" pic="mine" line={`${day(from)} to ${day(shiftDate(from, 6))}. ${mine ? `You have ${many(mine, 'shift')}.` : 'You have no shifts this week.'}${manager ? ` ${Math.round(hours * 10) / 10} hours planned.` : ''}`}><Act act="week" by={-7}>Earlier</Act><Act act="week" by={0}>This week</Act><Act act="week" by={7}>Later</Act>{manager && <><Act act="shift" look="go">Add a shift</Act><Act act="weekCopy">Copy last week</Act></>}</Top>
    {asked.length > 0 && <Panel tint title="Holiday requests"><Table heads={['Who', 'Dates', '#Days', '']} rows={asked.map(l => [l.name, `${day(l.from)} to ${day(l.to)}${l.kind === 'unpaid' ? ' (unpaid)' : ''}`, l.days, <Buttons><Act act="leaveYes" id={l.id} look="go">Approve</Act><Act act="leaveNo" id={l.id}>Decline</Act></Buttons>])} /></Panel>}
    <div className="week">{Array.from({ length: 7 }, (_, i) => shiftDate(from, i)).map(d => { const on = shifts.filter(s => dateAt(s.startsAt) === d), off = away.filter(a => a.from <= d && a.to >= d); return <Panel key={d} title={day(d)} look={d === today() ? 'now' : ''}>{on.map(s => <Shift key={s.id} s={s} manager={manager} />)}{off.map(a => <div key={a.userId} className="off"><b>{a.name}</b><span>On holiday</span></div>)}{!on.length && !off.length && <p className="muted">Nobody yet</p>}</Panel>; })}</div></>;
});
/** Every shop in the business side by side. */
export const Shops = loaded(async () => { const [list, people] = await Promise.all([api('/shops'), api('/access')]); return { list, people }; }, ({ list, people }) => <><Top title="Your shops" pic="van" line={list.length > 1 ? `${gbp(list.reduce((t, s) => t + s.today, 0))} taken today across ${list.length} shops.` : 'You have one shop. Add another whenever you open it.'}><Act act="shopNew" look="go">Add a shop</Act></Top>
  <div className="cols">{list.map(s => <Panel key={s.id} tint={s.here} title={s.name}><div className="big">{gbp(s.today)}</div><p>today, from {many(s.sales, 'sale')}</p><p>{gbp(s.week)} in the last 7 days. {many(s.working ?? 0, 'person', 'people')} working now.</p>{s.here ? <span className="tag">You are here</span> : <Act act="shopOpen" id={s.id} look="go">Open this shop</Act>}</Panel>)}</div>
  {people.length > 0 && <Panel title={`Who else can work in ${S.me.shop.name}`}><p>People from your other shops.</p><Table heads={['Name', 'Their shop', 'Role', '']} rows={people.map(p => [p.name, p.shop, p.role, <Act act="access" id={p.id} on={p.allowed ? '' : 1} look={p.allowed ? '' : 'go'}>{p.allowed ? 'Stop access' : 'Allow'}</Act>])} /></Panel>}</>);

/** What is kept, why, and for how long, as a table. */
export const Holds = ({ holds }) => <Table heads={['What', 'Whose', 'Why', 'How long']} rows={holds.map(h => [<b>{h.what}</b>, h.who, <>{h.why}<br /><span className="muted">{h.basis}</span></>, h.keep])} />;
/** Data protection: requests to answer, the notice, and what is kept. */
export const Privacy = loaded(async () => { const [n, list, c] = await Promise.all([api('/privacy'), api('/privacy/requests'), api('/settings')]); return { n, list, privacy: c.privacy }; }, ({ n, list }) => {
  const open = list.filter(r => !r.closedAt);
  return <><Top title="Privacy" pic="security" line={open.length ? `${many(open.length, 'request')} to answer${open.some(r => r.late) ? ', and at least one is overdue' : ''}.` : 'Nothing is waiting for an answer.'}><Act act="request" look="go">Write down a request</Act><Act act="breach">Record a data breach</Act><Act act="notice">Edit the privacy notice</Act></Top>
    <Panel title="Requests, complaints and breaches"><Table heads={['Type', 'Who and what', 'Answer by', '']} rows={list.map(r => [<b>{WORDS[r.kind]}</b>, <>{r.person && `${r.person}: `}{r.detail}{r.outcome && <><br /><span className="muted">Done: {r.outcome}</span></>}</>, r.closedAt ? 'Closed' : <><span className={r.late ? 'bad' : ''}>{when(r.dueAt)}</span>{!r.acknowledgedAt && <><br /><span className="tag">Not acknowledged</span></>}</>, r.closedAt ? '' : <Buttons>{!r.acknowledgedAt && <Act act="requestSeen" id={r.id}>Acknowledged</Act>}<Act act="requestDone" id={r.id} look="go">Close</Act></Buttons>])} none="No requests yet. Anyone can ask from My work, or you can write one down here." pic="shield" /></Panel>
    <Panel pic="shield" title="If data is lost or stolen"><p>Write it down straight away. You have {S.me.rules.breachHours} hours to tell the regulator if people could be harmed, and this screen counts them for you. <a href={n.regulatorUrl} target="_blank" rel="noopener">{n.regulator}</a></p></Panel>
    <Panel title="What is kept, why, and for how long"><Holds holds={n.holds} /></Panel></>;
});
