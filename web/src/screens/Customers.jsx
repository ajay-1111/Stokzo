// Loyalty customers, gift cards, and the money handled for lottery, PayPoint and others.
import { useState } from 'react';
import { find as findIn } from '../../../shared/search.js';
import { api } from '../lib/api.js';
import { S, changed, daysAgo, rank, refresh, today } from '../lib/store.js';
import { day, gbp, many, when } from '../lib/format.js';
import { Act, Buttons, Field, Nothing, Panel, Row, Table, Top } from '../ui/controls.jsx';
import { loaded } from './loaded.jsx';

/** What to show when a shop has not switched something on. */
const Off = ({ words, act }) => <Panel><Nothing pic="card">{words}</Nothing>{rank(S.me.user) > 2 ? <Act act={act} look="go">Switch it on</Act> : <p className="muted">The owner can switch it on.</p>}</Panel>;
/** Everybody in the loyalty scheme. */
function People({ d }) {
  const [q, set] = useState(''), { items, guessed } = findIn(q, d.list, { read: c => `${c.name} ${c.email ?? ''}`, codes: c => [c.phone ?? ''] }); if (!d.on) return <Off words="Give points for every pound spent. Customers join at the till." act="loyaltySet" />;
  return <Panel title="Loyalty customers"><p>{d.perPound} point{d.perPound === 1 ? '' : 's'} for each £1. Each point is worth {gbp(d.worth)}, from {d.least} points. All points together are worth {gbp(d.owed)}.</p><Field label="Search by name, email or phone" name="find" type="search" onChange={e => set(e.target.value)} />{guessed && <p className="guess">Nothing is spelled exactly like that. Did you mean one of these?</p>}
    <Table key={q} heads={['Customer', '#Points', 'Last seen', '']} rows={items.map(c => [<><b>{c.name}</b><br /><span className="muted">{[c.phone, c.email].filter(Boolean).join(', ') || 'Card only'}</span></>, c.points, when(c.seenAt), <Buttons><Act act="customerEdit" id={c.id}>Edit</Act><Act act="customerMore" id={c.id}>More</Act></Buttons>])} none={q ? 'Nobody matches.' : 'Nobody has joined yet. Press Loyalty on the till.'} pic="people" /></Panel>;
}
/** Every gift card and what is owed on them. */
const Gifts = ({ d }) => (!d.on ? <Off words="Sell gift cards at the till, on your own cards or printed on the receipt." act="giftSet" /> : <Panel title="Gift cards"><p>{many(d.count, 'card')} with {gbp(d.owed)} still to be spent. This is money you owe, so it is not in your sales until somebody spends it.</p>
  <Table heads={['Card', '#Left', 'Use by', '']} rows={d.list.map(g => [<><b>Ends {g.last4}</b>{g.blocked && <span className="tag"> Stopped</span>}<br /><span className="muted">{when(g.soldAt)}, {g.shop}</span></>, gbp(g.balance), day(g.expiresOn), <Buttons><Act act="giftStory" id={g.id}>History</Act><Act act="giftBlock" id={g.id} blocked={!g.blocked} look="plain">{g.blocked ? 'Allow again' : 'Stop'}</Act></Buttons>])} none="No gift cards sold yet." pic="card" /></Panel>);
/** Money taken and paid out for other companies. */
const Services = ({ d }) => (!S.me.shop.services.length ? <Off words="Record lottery, PayPoint and parcels, so the drawer always adds up." act="servicesSet" /> : <Panel title="Lottery and services"><form className="bar" onSubmit={e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); S.services = f; refresh(); }}><Row><Field label="From" name="from" type="date" value={d.from} required /><Field label="To" name="to" type="date" value={d.to} required /></Row><button>Show</button><a className="btn" href={`/api/services.csv?from=${d.from}&to=${d.to}`} download>Download</a></form>
  <p>Owed to the companies: <b>{gbp(d.owed)}</b>. Your share: <b>{gbp(d.share)}</b>. Check it against each company’s own statement.</p>
  <Table heads={['Service', '#How many', '#Money', '#Your share', '#Owed']} rows={d.list.map(x => [<><b>{x.label}</b><br /><span className="muted">{x.company}</span></>, x.count, gbp(x.amount), gbp(x.share), gbp(x.owed)])} none="Nothing between these dates." pic="receipt" /></Panel>);
/** The parts of this screen. */
const PARTS = [['people', 'Loyalty', People], ['gifts', 'Gift cards', Gifts], ['services', 'Lottery and services', Services]];
/** The screen. */
export const Customers = loaded(async () => { const s = S.services ?? { from: daysAgo(6), to: today() }, [people, gifts, services] = await Promise.all([api('/customers'), api('/gifts'), api(`/services?from=${s.from}&to=${s.to}`)]); return { people, gifts, services }; }, d => {
  const at = PARTS.find(p => p[0] === S.tab) ?? PARTS[0], Part = at[2];
  return <><Top title="Customers" pic="receipt" line={d.people.on ? `${many(d.people.count, 'customer')} collecting points, and ${gbp(d.gifts.owed)} waiting on gift cards.` : 'Points, gift cards, lottery and PayPoint, in one place.'}>{rank(S.me.user) > 2 && <><Act act="loyaltySet">Points settings</Act><Act act="giftSet">Gift card settings</Act><Act act="servicesSet">Services settings</Act></>}</Top>
    <div className="tabs" role="group" aria-label="What to show">{PARTS.map(([k, t]) => <button type="button" key={k} data-tab={k} aria-pressed={k === at[0]} onClick={() => { S.tab = k; changed(); }}>{t}</button>)}</div><Part d={d[at[0]]} /></>;
});
