// The till: products on one side, the basket on the other.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { S, amountOf, byId, can, cat, changed, level, toast, useStore } from '../lib/store.js';
import { calm } from '../lib/look.js';
import { gbp, many } from '../lib/format.js';
import { SC, catchScans, depositNow, inBasket, pointsNow, priceBasket, scan, search, total } from '../lib/basket.js';
import { api, refreshProducts, reloadMe } from '../lib/api.js';
import { run } from '../lib/actions.js';
import { Act, Pager, Roll, showTop } from '../ui/controls.jsx';
import { Bit, Goods } from '../ui/Art.jsx';

/** Fetch prices, recalls, offers and reductions when a till is opened, and every minute while it stays open. */
export const useFreshShop = () => useEffect(() => { const look = () => { if (S.online && !S.find && !S.dialog && !S.attempt) Promise.all([refreshProducts(), reloadMe()]).catch(() => {}); }; look(); const t = setInterval(look, 60000); return () => clearInterval(t); }, []);
/** How many products one page of the shelf holds. */
const SHELF = 60;
/** One product button, with a line showing how full its shelf is. */
function Item({ p }) {
  const n = inBasket(p.id), weighed = p.soldBy === 'weight', left = p.stock - n, l = level(p, n).toFixed(3), low = left <= p.reorderAt, at = useRef(null), was = useRef(l);
  useEffect(() => { if (was.current === l) return; was.current = l; const b = at.current; if (calm()) return; b.classList.remove('changed'); void b.offsetWidth; b.classList.add('changed'); }, [l]);
  /** Spread light from where the finger landed. */
  const touch = e => { const b = at.current.getBoundingClientRect(); at.current.style.setProperty('--tx', `${(e.clientX - b.left) / b.width * 100}%`); at.current.style.setProperty('--ty', `${(e.clientY - b.top) / b.height * 100}%`); };
  return <button type="button" ref={at} className={'item' + (p.recalled ? ' stopped' : '')} data-act="add" data-id={p.id} style={{ '--l': l }} onPointerDown={touch} onClick={() => run('add', { id: p.id })}>
    <Goods p={p} /><span>{p.name}{p.offerQty && <span className="offer">{p.offerQty} for {gbp(p.offerPrice)}</span>}</span>
    <span className="foot"><b>{gbp(p.price)}{weighed && <small>/kg</small>}</b><span className={low ? 'low' : ''}>{left > 0 ? weighed ? amountOf(p, left) : `${left} left` : 'None left'}</span></span>{p.recalled && <span className="stop">Recalled. Do not sell</span>}
    {n > 0 && <span className={'in' + (weighed ? ' heavy' : '')} aria-label={`${amountOf(p, n)} in basket`}>{amountOf(p, n)}</span>}<i className={'level' + (low ? ' low' : '')} /></button>;
}
/** The box that scanners type into, which also searches by name. */
function ScanBox() {
  const box = useRef(null), keys = useRef({ last: 0, quick: 0, timer: 0 }), empty = !S.find;
  useEffect(() => { if (matchMedia('(pointer:fine)').matches && !S.dialog && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) box.current.focus({ preventScroll: true }); }, [S.dialog, S.basket.length, total()]);
  useEffect(() => () => clearTimeout(keys.current.timer), []);
  /** Some scanners send no key at the end. A fast burst followed by a pause is a scan. */
  const type = e => {
    const k = keys.current, now = performance.now(); k.quick = now - k.last < SC.gap ? k.quick + 1 : 0; k.last = now; S.find = e.target.value;
    if (SC.end === 'none') { clearTimeout(k.timer); if (k.quick >= 5) k.timer = setTimeout(() => { const v = S.find.trim(); if (v.length >= 6) scan(v); }, 120); }
    changed();
  };
  /** The key at the end of a scan, or Enter after typing. */
  const key = e => { const v = S.find.trim(); if (v && (e.key === 'Enter' || (e.key === 'Tab' && SC.end === 'Tab' && keys.current.quick >= 5))) { e.preventDefault(); scan(v); } };
  return <div className="scan"><input id="scan" ref={box} value={S.find} onChange={type} onKeyDown={key} aria-label="Scan a barcode or type a name" placeholder="Scan, or type a name or number" autoComplete="off" enterKeyHint="done" data-empty={empty} />{'BarcodeDetector' in window && <Act act="camera">Use camera</Act>}<Act act="manual">Won’t scan</Act></div>;
}
/** One line of the basket. */
function Line({ l, i }) {
  const at = useRef(null), last = l === S.last; useEffect(() => { if (last && at.current.parentElement.scrollHeight > at.current.parentElement.clientHeight) at.current.scrollIntoView({ block: 'nearest' }); }, [last, l.qty]);
  const p = byId(l.productId), shown = l.extra ? null : l.manual ? { category: cat(l.categoryId)?.name, name: l.name, id: l.categoryId } : p;
  return <li ref={at} className={'new' + (last ? ' newest' : '')}>{l.extra ? <Bit name={{ gift: 'card', tab: 'people', returns: 'basket' }[l.extra] ?? 'receipt'} /> : <Goods p={shown} />}<div className="what">{l.name}<small>{l.extra ? (l.price < 0 ? 'Paid to the customer' : 'Not part of your sales') : l.grams ? `${amountOf(p, l.grams)}${l.pence ? ', price from the label' : ` at ${gbp(p?.price ?? l.price)} a kg`}` : l.reductionId ? <b className="deal">Reduced to clear</b> : l.deal ? <b className="deal">{l.deal}</b> : l.manual ? <><b className="hand">Typed in</b> {gbp(l.price)} each. {S.me.rules.reasons[l.reason]}</> : `${gbp(p?.price ?? l.price)} each`}</small></div>
    <div className="qty">{!l.extra && !l.grams && !l.reductionId && <><Act act="less" i={i} label={`One less ${l.name}`}>−</Act><span>{l.qty}</span><Act act="more" i={i} label={`One more ${l.name}`}>+</Act></>}{l.reductionId && l.qty > 1 && <span>{l.qty}</span>}</div><div className="num">{gbp(l.total)}</div><Act act="drop" look="plain" i={i} label={`Take out ${l.name}`}>×</Act></li>;
}
/** The whole till. */
export function Till() {
  useStore(); priceBasket(); const pay = useRef(null), jump = useRef(null), till = useRef(null), n = S.basket.reduce((t, l) => t + l.qty, 0), sum = total(), used = pointsNow(), saved = S.basket.reduce((t, l) => t + (l.extra || l.grams || l.reductionId ? 0 : (byId(l.productId)?.price ?? l.price) * l.qty - l.total), 0), me = S.me.shop, who = S.customer;
  const { items, guessed } = S.find ? search(S.find) : { items: S.tap ? S.products.filter(p => p.categoryId === S.tap) : S.products.filter(p => p.quick) }, [turn, setTurn] = useState({ of: '', at: 0 }), of = `${S.find}|${S.tap}`, page = turn.of === of ? Math.min(turn.at, Math.max(0, Math.ceil(items.length / SHELF) - 1)) : 0, list = items.slice(page * SHELF, page * SHELF + SHELF), shelf = useRef(null);
  useEffect(catchScans, []);
  useEffect(() => { if (!me.web) return; const look = () => { if (S.online && !S.busy) api('/web-orders/waiting').then(r => { if (r.n !== S.waiting) { if (r.n > S.waiting) toast('A new order has come in'); S.waiting = r.n; changed(); } }).catch(() => {}); }; look(); const t = setInterval(look, 15000); return () => clearInterval(t); }, []);
  useFreshShop();
  // The basket fills the space under whatever is above it, however tall that is.
  useLayoutEffect(() => { let was, soon; const set = () => { const top = till.current && `${Math.round(till.current.getBoundingClientRect().top + scrollY)}px`; if (top && top !== was) till.current.style.setProperty('--top', was = top); }, fit = () => { cancelAnimationFrame(soon); soon = requestAnimationFrame(set); }, eye = new ResizeObserver(fit); set(); eye.observe(document.body); addEventListener('resize', fit); return () => { cancelAnimationFrame(soon); eye.disconnect(); removeEventListener('resize', fit); }; }, []);
  // On a phone, the shortcut to the basket hides once the pay buttons are on screen.
  useEffect(() => { if (!n) return; const eye = new IntersectionObserver(e => jump.current?.classList.toggle('away', e[0].intersectionRatio > .98), { rootMargin: '0px 0px -60px', threshold: [0, .5, 1] }); eye.observe(pay.current); return () => eye.disconnect(); }, [n > 0]);
  return <><div className="till" ref={till}><section aria-label="Products"><ScanBox />
    <div className="taps" role="group" aria-label="Categories"><Act act="tap" id={0} pressed={!S.tap}>Quick</Act>{S.me.categories.filter(c => S.products.some(p => p.categoryId === c.id)).map(c => <Act key={c.id} act="tap" id={c.id} pressed={S.tap === c.id}>{c.name}</Act>)}</div>
    {guessed && <p className="guess" role="status">Nothing is spelled exactly like that. Did you mean one of these?</p>}<div className="shelf" ref={shelf}>{list.length ? list.map(p => <Item key={p.id} p={p} />) : <p className="muted">{S.find ? 'Nothing matches. Press Enter to sell it manually.' : S.tap ? 'No products in this category yet.' : 'Quick items appear here. Mark a product as a quick item in Stock.'}</p>}</div><Pager at={page} size={SHELF} all={items.length} go={at => { setTurn({ of, at }); showTop(shelf.current); }} /></section>
  <section className="basket" aria-label="Basket"><h2><span>Basket{n > 0 && <small>{many(n, 'item')}{S.basket.some(l => l.manual) && `, ${S.basket.filter(l => l.manual).length} typed in`}</small>}</span>{n > 0 && <Act act="clear" look="plain">Clear</Act>}</h2>
    {n ? <ul className="lines">{S.basket.map((l, i) => <Line key={(!l.grams && !l.reductionId && l.productId) || `m${i}`} l={l} i={i} />)}</ul> : <div className="empty"><Bit name="basket" /><p>Scan an item to start a sale. Everything you scan or type in shows here.</p></div>}
    {S.asked && <div className="member asked" role="status"><span>{S.asked}</span><Act act="askedDone">Dealt with</Act></div>}{S.receipt?.how === 'email' && <div className="member"><span>Their receipt will be emailed</span></div>}
    {S.order && <div className="member"><span><b>{S.order.from} {S.order.ref}</b> {S.order.name}</span><Act act="noOrder" look="plain" label="Leave this order">×</Act></div>}
    {S.waiting > 0 && !S.order && <div className="member"><span><b>{many(S.waiting, 'order')}</b> waiting for an answer</span><Act act="go" view="online">See</Act></div>}
    {who && <div className="member"><span><b>{who.name}</b> {who.points} points</span>{n > 0 && who.points >= me.loyalty.least && <Act act="points" pressed={S.usePoints}>{S.usePoints ? 'Keep points' : 'Use points'}</Act>}<Act act="noCustomer" look="plain" label={`Take ${who.name} off this sale`}>×</Act></div>}
    <div className="checkout">{n > 0 && saved > 0 && <div className="saved"><span>Offers</span><span>-{gbp(saved)}</span></div>}{used.pence > 0 && <div className="saved"><span>{used.points} points</span><span>-{gbp(used.pence)}</span></div>}{depositNow() > 0 && <div className="saved"><span>Bottle and can deposits</span><span>{gbp(depositNow())}</span></div>}<div className="total"><span>{sum < 0 ? 'Pay the customer' : 'To pay'}</span><b><Roll value={Math.abs(sum)} /></b></div>
      <div className="pay" ref={pay}>{S.order?.paid ? <Act act="pay" how="app" look="go" disabled={!n}>Already paid in the app. Hand over</Act> : <><Act act="pay" how="cash" look="go" disabled={!n}>Cash</Act><Act act="pay" how="card" look="go" disabled={!n}>Card</Act></>}</div></div>
    <div className="more">{n > 0 && me.gifts && <Act act="pay" how="gift" look="plain">Pay by gift card</Act>}{n > 0 && me.tabs && <Act act="pay" how="tab" look="plain">Put on a tab</Act>}{me.loyalty && !who && <Act act="loyalty" look="plain">Loyalty</Act>}{me.gifts && <Act act="gift" look="plain">Sell gift card</Act>}{me.services.length > 0 && <Act act="service" look="plain">Lottery and services</Act>}{me.tabs && <Act act="tabPay" look="plain">Pay off a tab</Act>}{me.takesBack && <Act act="bottles" look="plain">Bottles back</Act>}<Act act="asked" look="plain">Asked for</Act>{n > 0 && <Act act="park" look="plain">Park sale</Act>}{S.parked.length > 0 && <Act act="unpark" look="plain">Parked ({S.parked.length})</Act>}<Act act="refuse" look="plain">Refuse sale</Act>{can('drawer') && <Act act="drawer" look="plain">Open drawer</Act>}<Act act="recent" look="plain">Recent sales</Act>{S.me.shift ? <Act act="endShift" look="plain">End shift</Act> : <Act act="startShift" look="plain">Start shift</Act>}{me.kiosk && S.me.shift && me.linkedCard && <Act act="kioskStart" look="plain">Self-checkout</Act>}</div></section></div>
  {n > 0 && <button type="button" className="jump" ref={jump} data-act="jump" onClick={() => run('jump')}><span>{many(n, 'item')} in basket</span><b>{gbp(Math.abs(sum))}</b></button>}</>;
}
