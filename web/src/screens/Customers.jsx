// Loyalty customers, gift cards, and the money handled for lottery, PayPoint and others.
import { useState } from 'react';
import { find as findIn } from '../../../shared/search.js';
import { api } from '../lib/api.js';
import { S, daysAgo, rank, today } from '../lib/store.js';
import { day, gbp, many, when } from '../lib/format.js';
import { Act, Buttons, Field, Nothing, Panel, Dates, Table } from '../ui/controls.jsx';
import { loaded, parted } from './loaded.jsx';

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
const Services = ({ d }) => (!S.me.shop.services.length ? <Off words="Record lottery, PayPoint and parcels, so the drawer always adds up." act="servicesSet" /> : <Panel title="Lottery and services"><Dates keep="services" from={d.from} to={d.to}><a className="btn" href={`/api/services.csv?from=${d.from}&to=${d.to}`} download>Download</a></Dates>
  <p>Owed to the companies: <b>{gbp(d.owed)}</b>. Your share: <b>{gbp(d.share)}</b>. Check it against each company’s own statement.</p>
  <Table heads={['Service', '#How many', '#Money', '#Your share', '#Owed']} rows={d.list.map(x => [<><b>{x.label}</b><br /><span className="muted">{x.company}</span></>, x.count, gbp(x.amount), gbp(x.share), gbp(x.owed)])} none="Nothing between these dates." pic="receipt" /></Panel>);
/** Who owes the shop money. */
const Tabs = ({ d }) => (!d.on ? <Off words="Let people you trust pay later, up to a limit you choose." act="tabsSet" /> : <Panel title="Tabs"><p>Customers owe you {gbp(d.owed)} in all.</p><Act act="tabEdit" look="go">Open a tab</Act><Table heads={['Customer', '#Owes', '#Limit', 'Last used', '']} rows={d.list.map(t => [<><b>{t.name}</b>{t.overdue && <span className="tag"> Late</span>}{!t.active && <span className="tag"> Closed</span>}<br /><span className="muted">{t.phone}</span></>, gbp(t.balance), gbp(t.most), when(t.lastAt), <Buttons><Act act="tabEdit" id={t.id}>Edit</Act><Act act="tabStory" id={t.id}>History</Act></Buttons>])} none="Nobody has a tab yet." pic="people" /><p className="muted">To take money off a tab, press "Pay off a tab" on the till.</p></Panel>);
/** Bottle and can deposits. */
const Deposits = ({ d }) => <Panel title="Bottle and can deposits"><Dates keep="deposits" from={d.from} to={d.to} /><p>From {day(d.starts)}, the till adds {gbp(d.pence)} for each plastic bottle or can by itself. {many(d.marked, 'product')} marked with a container so far. Mark the rest in Stock.</p><Table whole heads={['What', '#Amount']} rows={[['Deposits customers paid', gbp(d.taken)], [`Paid back for ${many(d.containers, 'container')}`, gbp(d.back)], ['Fee you can claim for taking them back', gbp(d.fee)]]} /><p>{d.returns ? 'This shop takes empty containers back.' : 'This shop does not take empty containers back.'}</p>{rank(S.me.user) > 2 && <Act act="depositSet">Change this</Act>}</Panel>;
/** Fetch one part and draw it. */
const part = (get, View) => loaded(async () => ({ d: await get() }), View);
/** The dates a report was last asked for, or the last week. */
const span = k => { const s = S[k] ?? { from: daysAgo(6), to: today() }; return `from=${s.from}&to=${s.to}`; };
/** The screen. */
export const Customers = parted({ title: 'Customers', pic: 'receipt', line: 'Points, gift cards, tabs, lottery and deposits, in one place.', extra: () => rank(S.me.user) > 2 && <><Act act="loyaltySet">Points settings</Act><Act act="giftSet">Gift card settings</Act><Act act="tabsSet">Tab settings</Act><Act act="servicesSet">Services settings</Act></>,
  parts: [['people', 'Loyalty', loaded(async () => ({ d: await api('/customers') }), People)], ['gifts', 'Gift cards', part(() => api('/gifts'), Gifts)], ['tabs', 'Tabs', part(() => api('/tabs'), Tabs)], ['services', 'Lottery and services', part(() => api(`/services?${span('services')}`), Services)], ['deposits', 'Bottle deposits', part(() => api(`/deposits?${span('deposits')}`), Deposits)]] });
