// The page a shop's customers use to order ahead. Nobody signs in, and nothing is paid here.
import { useEffect, useState } from 'react';
import { memory } from '../lib/store.js';
import { clockTime, gbp, many, uuid } from '../lib/format.js';
import { find as findIn } from '../../../shared/search.js';
import { Field, Row } from '../ui/controls.jsx';
import { Goods, Scene } from '../ui/Art.jsx';
import { Logo } from './Door.jsx';

/** Talk to the shop's order page. */
const ask = async (slug, path = '', body) => { const r = await fetch(`/api/shop/${encodeURIComponent(slug)}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Something went wrong'); return j; };
/** What to say at each stage. */
const SAY = { new: ['Sent', 'The shop has not answered yet. Keep this page open.'], accepted: ['Accepted', 'They are getting it ready.'], ready: ['Ready', 'Come and collect it. Pay at the till.'], collected: ['Collected', 'Thank you.'], refused: ['Sorry, not this time', ''], cancelled: ['Cancelled', ''] };
/** Follow one order until it is finished. */
function Follow({ slug, id, again }) {
  const [o, set] = useState(null), [bad, say] = useState(''); useEffect(() => { let on = true; const look = () => ask(slug, `/orders/${id}`).then(x => on && set(x), e => on && say(e.message)); look(); const t = setInterval(look, 10000); return () => { on = false; clearInterval(t); }; }, [id]);
  if (!o) return <p>{bad || 'Loading'}</p>; const [head, line] = SAY[o.status], over = ['collected', 'refused', 'cancelled'].includes(o.status);
  return <section className="panel" aria-live="polite"><Scene name="online" /><h1>{head}</h1><p>{line} {o.why}</p><p>Your order number is</p><div className="big">{o.ref}</div>{o.status === 'accepted' && <p>Ready from about {clockTime(o.readyAt)}.</p>}<ul className="pick">{o.lines.map((l, i) => <li key={i}><b>{l.qty}</b> {l.name}</li>)}</ul><p>To pay in the shop: <b>{gbp(o.total)}</b></p>{o.status === 'new' && <button type="button" onClick={() => ask(slug, `/orders/${id}/cancel`, {}).then(set, e => say(e.message))}>Cancel my order</button>}{over && <button type="button" className="go" onClick={again}>Order again</button>}{bad && <p className="bad" role="alert">{bad}</p>}</section>;
}
/** The page. */
export function OrderPage({ slug }) {
  const key = `order:${slug}`, [shop, set] = useState(null), [bad, say] = useState(''), [q, find] = useState(''), [cart, put] = useState({}), [mine, follow] = useState(memory.get(key)), [busy, wait] = useState(false), [draft] = useState(uuid);
  useEffect(() => { ask(slug).then(set, e => say(e.message)); }, [slug]); useEffect(() => { document.title = shop ? `Order from ${shop.shop}` : 'Order ahead'; }, [shop]);
  if (mine) return <main className="shopfront"><Follow slug={slug} id={mine} again={() => { memory.drop(key); follow(null); location.reload(); }} /></main>; if (!shop) return <main className="shopfront"><p role="alert">{bad || 'Loading'}</p></main>;
  const { items, guessed } = findIn(q, shop.products, { read: p => `${p.name} ${p.category}` }), lines = shop.products.filter(p => cart[p.id]).map(p => ({ ...p, qty: cart[p.id] })), total = lines.reduce((t, l) => t + (l.price + l.deposit) * l.qty, 0), add = (p, n) => put({ ...cart, [p.id]: Math.max(0, Math.min(p.max, (cart[p.id] ?? 0) + n)) }), groups = [...new Set(items.map(p => p.category))];
  /** Send the order. The number is made once, so pressing twice sends one order. */
  const send = async e => { e.preventDefault(); if (busy) return; wait(true); say(''); const f = Object.fromEntries(new FormData(e.target)); try { const o = await ask(slug, '/orders', { id: draft, name: f.name, phone: f.phone, note: f.note || undefined, lines: lines.map(l => ({ productId: l.id, qty: l.qty })) }); memory.set(key, o.id); follow(o.id); scrollTo(0, 0); } catch (x) { say(x.message); } finally { wait(false); } };
  return <main className="shopfront list"><header className="lead-in"><div><h1>{shop.shop}</h1><p>{shop.about || 'Order now, collect and pay in the shop.'} Usually ready in {many(shop.minutes, 'minute')}.</p></div><Scene name="online" /></header>
    <Field label="Search" name="q" type="search" onChange={e => find(e.target.value)} />{guessed && <p className="guess">Did you mean one of these?</p>}
    {groups.map(g => <section key={g}><h2>{g}</h2><div className="picks">{items.filter(p => p.category === g).map(p => <div key={p.id} className={cart[p.id] ? 'taken' : ''}><Goods p={p} /><span><b>{p.name}</b><small>{gbp(p.price)}{p.deposit > 0 && ` + ${gbp(p.deposit)} deposit`}{p.id18 && ', bring ID'}</small></span><span className="qty">{cart[p.id] ? <><button type="button" aria-label={`One less ${p.name}`} onClick={() => add(p, -1)}>−</button><b>{cart[p.id]}</b></> : null}<button type="button" aria-label={`Add ${p.name}`} data-add={p.id} disabled={(cart[p.id] ?? 0) >= p.max} onClick={() => add(p, 1)}>+</button></span></div>)}</div></section>)}{!items.length && <p className="muted">Nothing matches.</p>}
    {lines.length > 0 && <form className="panel" id="send" onSubmit={send}><h2>Your order</h2><ul className="pick">{lines.map(l => <li key={l.id}><b>{l.qty}</b> {l.name}<span>{gbp((l.price + l.deposit) * l.qty)}</span></li>)}</ul><div className="big">About {gbp(total)}</div><p className="muted">Offers are taken off by the shop. You pay when you collect.{lines.some(l => l.id18) && ' Bring photo ID: some of this is only for over 18s.'}</p><Row><Field label="Your name" name="name" required maxLength="60" autoComplete="name" /><Field label="Phone number" name="phone" type="tel" required maxLength="30" autoComplete="tel" /></Row><Field label="Anything to add? (optional)" name="note" maxLength="200" />{bad && <p className="bad" role="alert">{bad}</p>}<button className="go" disabled={busy}>Send my order</button><p className="muted">{shop.shop} uses your name and number only for this order, and deletes them {shop.keepDays} days after it is finished.{shop.contact && ` Questions: ${shop.contact}`}</p></form>}
    {lines.length > 0 && <a className="toorder" href="#send" onClick={e => { e.preventDefault(); document.getElementById('send').scrollIntoView(); }}><span>{many(lines.reduce((t, l) => t + l.qty, 0), 'item')}</span><b>{gbp(total)}</b></a>}<footer><Logo /></footer></main>;
}
