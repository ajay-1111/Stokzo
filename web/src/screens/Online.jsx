// Orders placed ahead, and groups of neighbouring shops.
import { useEffect } from 'react';
import { api, refreshProducts } from '../lib/api.js';
import { S, rank, refresh } from '../lib/store.js';
import { clockTime, day, gbp, many, when } from '../lib/format.js';
import { Act, Buttons, Nothing, Panel, Table, Top } from '../ui/controls.jsx';
import { loaded } from './loaded.jsx';

/** What each stage is called. */
const STATE = { new: 'New', accepted: 'Getting it ready', ready: 'Ready', collected: 'Handed over', refused: 'Refused', cancelled: 'Cancelled' };
/** Look again now and then, while the screen is open. */
const useFresh = seconds => useEffect(() => { const t = setInterval(() => { if (!S.dialog && S.online) refresh(); }, seconds * 1000); return () => clearInterval(t); }, []);
/** One open order. */
const Order = ({ o }) => <section className={`panel order ${o.status}`}><h2>{o.from} {o.ref}<span className="tag"> {STATE[o.status]}</span></h2><p>{o.name}{o.phone && <>, <a href={`tel:${o.phone.replace(/[^\d+]/g, '')}`}>{o.phone}</a></>}<br /><span className="muted">{clockTime(o.at)}{o.readyAt && `, wanted from ${clockTime(o.readyAt)}`}. {o.paid ? 'Paid in the app.' : 'Pays at the till.'}</span></p>{o.note && <p><b>Note:</b> {o.note}</p>}
  <ul className="pick">{o.lines.map((l, i) => <li key={i}><b>{l.qty}</b> {l.name}{!l.productId && <span className="tag"> Not matched</span>}</li>)}</ul><p className="big">{gbp(o.total)}</p><Buttons>{o.status === 'new' && <Act act="orderState" id={o.id} status="accepted" look="go">Accept</Act>}{o.status === 'accepted' && <Act act="orderState" id={o.id} status="ready">It is ready</Act>}{o.status !== 'new' && <Act act="orderSell" id={o.id} look="go">Hand over</Act>}<Act act="orderRefuse" id={o.id} look="plain">Refuse</Act></Buttons></section>;
/** Every order placed ahead. */
export const Online = loaded(async () => { await refreshProducts(); const d = await api('/web-orders'); S.waiting = d.list.filter(o => o.status === 'new').length; return { d }; }, ({ d }) => {
  useFresh(15); const open = d.list.filter(o => ['new', 'accepted', 'ready'].includes(o.status)), past = d.list.filter(o => !open.includes(o)), link = d.slug && `${location.origin}/#order=${d.slug}`;
  return <><Top title="Online orders" pic="online" line={open.length ? `${many(open.length, 'order')} open.` : 'No orders waiting.'}>{d.on && link && <><Act act="copyLink" link={link}>Copy my order page</Act><a className="btn" href={link} target="_blank" rel="noreferrer">See it</a></>}{rank(S.me.user) > 2 && <Act act="webSet">Order page settings</Act>}</Top>
    {open.length ? <div className="orders">{open.map(o => <Order key={o.id} o={o} />)}</div> : <Panel><Nothing pic="basket">{d.on ? 'Share your order page. New orders show here and on the till.' : 'New orders from delivery apps show here and on the till.'}</Nothing></Panel>}
    <Panel title="Finished"><Table heads={['Order', 'When', '#Total', 'Status']} rows={past.map(o => [`${o.from} ${o.ref}`, when(o.at), gbp(o.total), <>{STATE[o.status]}{o.why && <><br /><span className="muted">{o.why}</span></>}</>])} none="Nothing yet." /></Panel></>;
});

/** One thing posted in a group. */
function Post({ p, me }) {
  const mine = p.replies.find(r => r.shopId === me); return <section className="panel"><h2>{p.kind === 'spare' ? 'Spare: ' : 'Order together: '}{p.name}</h2><p>{p.kind === 'spare' ? `${p.qty} at ${gbp(p.price)} each` : `${p.taken} of ${p.qty} wanted, at ${gbp(p.price)} each`}, until {day(p.until)}. {p.mine ? 'Posted by you.' : `${p.shop}, ${p.contact}`}{p.note && <><br /><span className="muted">{p.note}</span></>}</p>
    {p.kind === 'bulk' && <><i className="tube" style={{ '--f': `${Math.min(100, Math.round((p.taken / p.qty) * 100))}%` }} />{p.taken >= p.qty && <p><b>There are enough now. The shop that started it can place the order.</b></p>}</>}
    {p.replies.length > 0 && <Table whole heads={['Shop', '#Wants', 'Status', '']} rows={p.replies.map(r => [<>{r.shop}{p.mine && <><br /><span className="muted">{r.contact}</span></>}</>, r.qty, { asked: 'Asked', agreed: 'Agreed', done: 'Done', refused: 'Not this time' }[r.status], p.mine && !['done', 'refused'].includes(r.status) ? <Buttons>{r.status === 'asked' && <Act act="groupAnswer" post={p.id} shop={r.shopId} status="agreed">Agree</Act>}<Act act="groupAnswer" post={p.id} shop={r.shopId} status="done" look="go">Handed over</Act><Act act="groupAnswer" post={p.id} shop={r.shopId} status="refused" look="plain">No</Act></Buttons> : ''])} />}
    <Buttons>{(!p.mine || p.kind === 'bulk') && (!mine || mine.status === 'asked') && <Act act="groupReply" post={p.id} look="go">{mine ? 'Change how many I want' : p.kind === 'spare' ? 'I would like some' : 'Count me in'}</Act>}{p.mine && <Act act="groupClose" id={p.id} look="plain">Close it</Act>}</Buttons></section>;
}
/** Shops nearby that help each other. */
export const Neighbours = loaded(async () => { await refreshProducts(); return { d: await api('/groups') }; }, ({ d }) => {
  const owner = rank(S.me.user) > 2; return <><Top title="Neighbours" pic="neighbours" line="Share spare stock with shops you trust, and order together for a better price.">{owner && <><Act act="groupJoin" look="go">Join a group</Act><Act act="groupMake">Start a group</Act></>}</Top>
    {!d.list.length && <Panel><Nothing pic="people">Start a group and give its code to shops you trust, or join one with a code. They see only what you post, never your sales or prices.</Nothing></Panel>}
    {d.list.map(g => <div key={g.id}><Panel title={g.name}><p>{g.shops.map(s => s.name).join(', ')}</p><Buttons><Act act="groupPost" circle={g.id} kind="spare" look="go">Offer spare stock</Act><Act act="groupPost" circle={g.id} kind="bulk">Order together</Act>{owner && <Act act="groupLeave" id={g.id} look="plain">Leave</Act>}</Buttons>{!g.posts.length && <p className="muted">Nothing posted right now.</p>}</Panel>{g.posts.map(p => <Post key={p.id} p={p} me={d.me} />)}</div>)}</>;
});
