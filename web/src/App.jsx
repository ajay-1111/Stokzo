// The whole app: the right page for whoever is here, and the frame around every screen.
import { Suspense, lazy, useEffect, useState } from 'react';
import { S, changed, memory, refresh, toast, useStore } from './lib/store.js';
import { api, load } from './lib/api.js';
import { follow, noteMove, startAt } from './lib/moves.js';
import { run } from './lib/actions.js';
import { calm } from './lib/look.js';
import { showIn } from './lib/language.js';
import { faceCustomer } from './lib/facing.js';
import { sync } from './actions/till.jsx';
import './actions/stock.jsx';
import './actions/office.jsx';
import './actions/business.jsx';
import './actions/account.jsx';
import './actions/customers.jsx';
import { Icon, Bit } from './ui/Art.jsx';
import { Act } from './ui/controls.jsx';
import { DialogHost } from './ui/Dialog.jsx';
import { DOORS, Door, Front, LinkPage, Logo, Notice } from './screens/Door.jsx';
import { Facing } from './screens/Facing.jsx';
import { Till } from './screens/Till.jsx';
import { Dashboard, Fix, Home, Reports, Stock } from './screens/Shop.jsx';
import { Log, Mine, Setup, Team } from './screens/Office.jsx';
import { Customers } from './screens/Customers.jsx';
import { Orders, Privacy, Rota, Shops } from './screens/Business.jsx';
import { Devices } from './screens/Devices.jsx';
import { Manage } from './screens/Manage.jsx';
import { Money } from './screens/Money.jsx';
import { Care } from './screens/Care.jsx';
import { Helpers } from './screens/Helpers.jsx';
import { Neighbours, Online } from './screens/Online.jsx';
import { OrderPage } from './screens/OrderPage.jsx';
import { SelfCheckout } from './screens/SelfCheckout.jsx';
import './actions/shop.jsx';
import './actions/extra.jsx';
import { Plan } from './screens/Plan.jsx';
import { Legal, Status } from './screens/Legal.jsx';
import { ChatBox, Contact, Help, News, TicketPage } from './screens/Support.jsx';
import { finishConnect } from './actions/shop.jsx';
import { VIEWS, firstView, menu, roleName } from './screens/views.js';

/** The support desk is fetched only by the people who use it. */
const Desk = lazy(() => import('./screens/Desk.jsx')), DeskJoin = lazy(() => import('./screens/Desk.jsx').then(m => ({ default: m.DeskJoin })));
const SCREENS = { plan: Plan, support: Help, money: Money, care: Care, helpers: Helpers, online: Online, neighbours: Neighbours, customers: Customers, devices: Devices, manage: Manage, home: Home, dashboard: Dashboard, till: Till, stock: Stock, reports: Reports, fix: Fix, team: Team, setup: Setup, mine: Mine, log: Log, orders: Orders, rota: Rota, shops: Shops, privacy: Privacy };

/** Says when the till is offline or sales are waiting. */
function NetBar() {
  const n = S.queue.length, stuck = S.queue.filter(q => q.error).length; if (S.online && !n) return null;
  return <div id="net" className="net"><span>{!S.online && 'No connection. You can keep selling for cash or on a separate card machine. '}{n > 0 && `${n} sale${n > 1 ? 's' : ''} saved on this till, waiting to send.`}{stuck > 0 && ` ${stuck} need checking.`}</span>{n > 0 && <Act act="queue">See them</Act>}</div>;
}
/** The menu. On a phone the first few are along the bottom, and the rest are under More. */
function Rail() {
  const groups = menu(), flat = groups.flatMap(g => g[1]), dock = flat.length > 5 ? 4 : 5, now = k => (k === S.view ? 'page' : undefined);
  return <div className="rail"><nav aria-label="Main">{groups.map(([t, v]) => [t && <small key={t} className="rest">{t}</small>, ...v.map(k => <Act key={k} act="go" view={k} look={flat.indexOf(k) >= dock ? 'rest' : ''} current={now(k)}><Icon name={k} />{VIEWS[k][0]}</Act>)])}{flat.length > dock && <Act act="more_views" look="extra" current={flat.indexOf(S.view) >= dock ? 'page' : undefined}><Icon name="more" />More</Act>}</nav></div>;
}
/** Everything somebody sees after signing in. */
function Shell() {
  const u = S.me.user, Screen = SCREENS[S.view]; useEffect(noteMove);
  return <><header><Logo /><strong>{S.me.shop.name}</strong><Act act="find">Find</Act><Act act="talk" look="icon" label="Talk to Stokzo"><Icon name="mic" /></Act><Act act="person_menu" look="me"><span>{u.name.split(' ')[0]}</span><small>{roleName(u)}</small></Act></header>
    {S.me.shop.practice && <div className="net practice">Practice card machine. No card money is being taken.</div>}{S.me.late && <div className="net"><span>A payment for Stokzo did not go through. Your tills keep working.</span><Act act="go" view="plan">Put it right</Act></div>}{S.me.terms?.length > 0 && <div className="net"><span>Our terms are ready for you to read.</span><Act act="termsAccept">Read them</Act></div>}<News /><NetBar />
    <div className="frame"><Rail /><main id="view" className={S.view === 'till' ? 'wide' : ''}><Screen key={S.view + S.me.shop.id} /></main></div></>;
}
/** Which page somebody who is not signed in should see. */
function Outside() {
  const [at, go] = useState(() => location.hash.slice(1));
  useEffect(() => { const f = () => { if (S.me && !/^#(legal|status|privacy)/.test(location.hash)) return changed(); go(location.hash.slice(1)); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  if (at.startsWith('set=')) return <LinkPage token={at.slice(4)} done={door => { location.hash = door; go(door); }} />;
  if (at.startsWith('ticket=')) return <TicketPage key={at} token={at.slice(7)} />;
  return <>{at === 'privacy' ? <Notice /> : at === 'status' ? <Status /> : /^legal(=|$)/.test(at) ? <Legal page={at.slice(6)} /> : at === 'contact' ? <Contact /> : DOORS[at] ? <Door key={at} who={at} /> : <Front />}<ChatBox /></>;
}
/** Keeps the dashboard live, sends waiting sales, and answers a new customer screen, while somebody is signed in. */
function useLive() {
  const id = S.me?.user.id, shop = S.me?.shop.id, sees = S.me?.user.reports;
  useEffect(() => { if (!sees) return; let soon; const events = new EventSource('/api/events'); events.onmessage = () => { clearTimeout(soon); soon = setTimeout(() => { if (S.view === 'dashboard' && !S.dialog) refresh(); }, 400); }; return () => { clearTimeout(soon); events.close(); }; }, [id, shop, sees]);
  useEffect(() => { if (!id) return; sync(); const t = setInterval(() => { if (!S.online || S.queue.length) api('/me').then(sync).catch(() => {}); }, 10000); return () => clearInterval(t); }, [id]);
  useEffect(() => { if (id && location.hash.slice(0, 8) !== '#display') return faceCustomer(); }, [id]);
  useEffect(() => { if (id) return follow(); }, [id]);
  useEffect(() => { const f = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.me && !S.kiosk && !S.dialog) { e.preventDefault(); run('find'); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
}
/** A soft light that follows the pointer across a card. */
const shine = e => { const c = e.pointerType === 'mouse' && !calm() && e.target.closest?.('.item,.quick button'); if (!c) return; const b = c.getBoundingClientRect(); c.style.setProperty('--x', `${e.clientX - b.left}px`); c.style.setProperty('--y', `${e.clientY - b.top}px`); };
/** The start of everything. */
export function App() {
  useStore(); useLive(); const lang = S.me ? S.me.user.lang ?? 'en' : memory.get('lang', 'en'); useEffect(() => { showIn(lang).then(changed); }, [lang]); useEffect(() => { load().then(() => { if (S.me) { S.view = startAt(); finishConnect(); } }).catch(e => toast(e.message)).finally(() => { S.starting = false; changed(); }); }, []);
  if (/^#display(=|$)/.test(location.hash)) return <Facing />; if (location.hash.startsWith('#order=')) return <OrderPage slug={location.hash.slice(7)} />;
  if (S.me && /^#(legal(=|$)|status$|privacy$)/.test(location.hash)) return <Outside />;
  const deskAt = /^#desk(-set=|\/|$)/.exec(location.hash); if (!S.ready || S.starting) return null; // the right screen first, never a flash of the wrong one
  if (S.me && !deskAt && !VIEWS[S.view]?.[1](S.me.user)) S.view = firstView();
  return <div className="app" onPointerMove={shine}>{deskAt ? <Suspense fallback={null}>{deskAt[1] === '-set=' ? <DeskJoin token={location.hash.slice(10)} /> : <Desk />}</Suspense> : location.hash.startsWith('#ticket=') && S.me ? <TicketPage token={location.hash.slice(8)} /> : S.me ? S.kiosk && S.me.shop.kiosk && S.me.shift ? <SelfCheckout /> : <Shell /> : <Outside />}<DialogHost />
    {S.sold && <button type="button" id="sold" key={S.sold.key} aria-live="assertive" onClick={() => { S.sold = null; changed(); }}><Bit name="sold" /><div><span>{S.sold.note}</span><b>{S.sold.head}</b></div></button>}
    <div id="toast" data-n={S.toasts} role="status" aria-live="polite">{S.toast}{S.undo && <button type="button" id="undo" onClick={() => run('undoNow')}>Undo</button>}{S.also && <button type="button" id="also" onClick={() => { const f = S.also[1]; S.toast = ''; S.undo = S.also = null; changed(); f(); }}>{S.also[0]}</button>}</div></div>;
}
