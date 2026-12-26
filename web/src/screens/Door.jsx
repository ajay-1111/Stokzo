// What people see before they sign in: the home page, the two doors, the page behind an emailed link, the privacy notice and the customer's screen.
import { useEffect, useRef, useState } from 'react';
import LANGUAGES from '../../../shared/languages/names.json';
import { ownerArt, counterArt, teamArt, streetArt, moment, trouble } from '../art.js';
import { api, load } from '../lib/api.js';
import { A, run } from '../lib/actions.js';
import { S, changed, memory, toast } from '../lib/store.js';
import { calm } from '../lib/look.js';
import { NAME, gbp } from '../lib/format.js';
import { hearTill } from '../lib/basket.js';
import { sync } from '../actions/till.jsx';
import { Art, Bit, Scene } from '../ui/Art.jsx';
import { Buttons, Field, Roll } from '../ui/controls.jsx';
import { Holds } from './Business.jsx';
import { firstView } from './views.js';

/** The name and mark. */
export const Logo = ({ href }) => (href ? <a className="logo" href={href} aria-label="Stokzo home">{NAME}</a> : <span className="logo" role="img" aria-label="Stokzo">{NAME}</span>);
/** What each door says. */
export const DOORS = { owner: { title: 'Owner sign-in', line: 'Your shop, from anywhere.', other: 'team', swap: 'I work here' }, team: { title: 'Employee sign-in', line: 'Your shift, your hours, your pay.', other: 'owner', swap: 'I own the shop' } };
/** The goods in the shop on the home page. */
const DEMO = [['Merlot 75cl', 'Merlot', 899, 9], ['Pale ale 500ml', 'Pale ale', 250, 12], ['Bag of ice 2kg', 'Ice', 250, 3], ['Salted crisps 150g', 'Crisps', 225, 4]].map(([name, small, price, full]) => ({ name, short: small, price, stock: full, full }));
const DAY = [['delivery', 'Morning', 'Book in the delivery', 'Scan the boxes and every shelf count goes up.'], ['scan', 'Afternoon', 'Sell, however it scans', 'Cash, card or gift card, with points and age checks built in.'], ['stock', 'Evening', 'Know what is running out', 'The order list is ready before the shelf is empty.'], ['close', 'Close', 'Count up and go home', 'Expected cash against counted cash, then a summary by email.']];
const MORE = [['basket', 'Orders before they arrive', 'Your own order page, and orders from Uber Eats, Deliveroo and Just Eat, all on one till.'], ['scanner', 'Check a delivery with a photo', 'It reads the invoice, finds what is short or dearer, and writes the message to get it back.'], ['chart', 'See where the money went', 'Losses by cause, bills ahead, and a warning before the bank runs out.'], ['shield', 'Ready for an inspector', 'Daily checks, age checks, recalls and training, in one file you can hand over.'], ['till', 'Self-checkout when it is busy', 'Turn any tablet into a second till. Staff step in only for age checks.'], ['people', 'In the words your team reads', 'The till in English, Hindi, Punjabi, Gujarati, Urdu, Tamil and Polish.']];
const TROUBLE = [['scan', 'It will not scan', 'Pick a category, type the price, tap a reason. Match it to a product later.'], ['offline', 'The internet drops', 'Sales stay safely on the till and send themselves when it is back.'], ['drawer', 'The drawer will not open', 'The till says so straight away, while the customer is still there.']];

/** A shop that visitors can sell from. */
function Street() {
  const at = useRef(null), [sum, setSum] = useState(0), [said, say] = useState('Tap a shelf to sell from it'), art = useState(() => streetArt(DEMO))[0], left = useRef(DEMO.map(p => p.full)), timer = useRef(0);
  /** Show how many are left of one thing. */
  const paint = i => { const n = left.current[i], p = DEMO[i], t = at.current.querySelector(`[data-left="${i}"]`); at.current.querySelectorAll(`[data-unit="${i}"]`).forEach((u, k) => u.classList.toggle('gone', k >= n)); t.textContent = n ? `${n} left` : 'Reorder'; t.classList.toggle('low', n <= Math.ceil(p.full * .25)); };
  /** Sell one, or refill an empty shelf. */
  const sell = i => { const p = DEMO[i]; if (!left.current[i]) { left.current[i] = p.full; say(`${p.short} delivered`); } else { left.current[i]--; setSum(x => x + p.price); say(`${p.short} sold`); } paint(i); };
  const touch = e => { const g = e.target.closest?.('[data-demo]'); if (g) { e.preventDefault(); clearInterval(timer.current); sell(Number(g.dataset.demo)); } };
  useEffect(() => { let turn = 0; timer.current = setInterval(() => { if (!document.hidden && !calm()) sell([0, 1, 3, 1, 2, 0, 1][turn++ % 7]); }, 1900); return () => clearInterval(timer.current); }, []);
  return <div className="demo"><Art svg={art} innerRef={at} onClick={touch} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') touch(e); }} /><div className="lead tally"><span id="said">{said}</span><b><Roll value={sum} /></b></div></div>;
}
/** One row of names that moves slowly along. The second copy only fills the gap, so it is hidden from screen readers. */
const Reel = ({ pic, title, line, names, back }) => <div className="reel"><div className="what"><Bit name={pic} /><div><h3>{title}</h3><p>{line}</p></div></div><div className="track">{[0, 1].map(k => <ul key={k} aria-hidden={k === 1} className={back ? 'back' : ''}>{names.map(n => <li key={n}>{n}</li>)}</ul>)}</div></div>;
/** What works with Stokzo, straight from the list of devices on the server. */
function Works() {
  const [d, set] = useState(null), [still, stop] = useState(calm); useEffect(() => { api('/devices').then(set).catch(() => {}); }, []); if (!d) return null;
  const all = list => [...new Set(list.flatMap(x => x.like ?? [x.name]))].map(n => n.replace(/^any/, 'Any')), linked = d.cards.filter(c => c.use).map(c => c.name);
  return <section className="works" id="works" data-still={still}><header><div><h2>Keep the kit you already have</h2><p>Any till, any card machine, any scanner, any everyday receipt printer. Connect it in a few taps, with a guide that walks you through each one.</p></div><button type="button" className="plain" aria-pressed={still} onClick={() => stop(!still)}>{still ? 'Play' : 'Pause'}</button></header>
    <Reel pic="till" title="Tills" line="Anything with a browser." names={all(d.tills)} /><Reel pic="card" title="Card machines" line={`The amount goes across by itself on ${linked.slice(0, -1).join(', ')} and ${linked.at(-1)}. With any other, staff type it in.`} names={d.cards.slice(0, -1).map(c => c.name)} back />
    <Reel pic="scanner" title="Scanners" line="Cable, cordless, Bluetooth or the camera." names={all(d.scanners)} /><Reel pic="printer" title="Receipt printers and drawers" line="Any that speak ESC/POS, which most do." names={all(d.printers)} back />
    <small className="muted">Names belong to their owners. Listing one means it is made to work with Stokzo, not that we are partners.</small></section>;
}
/** One of the two ways in. It leans towards the pointer. */
function Way({ to, art, title, line, points, go }) {
  const at = useRef(null), lean = e => { if (e.pointerType !== 'mouse' || calm()) return; const b = at.current.getBoundingClientRect(), s = at.current.style; s.setProperty('--rx', `${((b.top + b.height / 2 - e.clientY) / b.height) * 5}deg`); s.setProperty('--ry', `${((e.clientX - b.left - b.width / 2) / b.width) * 5}deg`); s.setProperty('--x', `${e.clientX - b.left}px`); s.setProperty('--y', `${e.clientY - b.top}px`); };
  return <a className="door" href={`#${to}`} ref={at} onPointerMove={lean}><div className="pic"><Art svg={art} /></div><h3>{title}</h3><p>{line}</p><ul>{points.map(x => <li key={x}>{x}</li>)}</ul><span>{go}</span></a>;
}
/** The home page. */
export function Front() {
  const [open, setOpen] = useState(false); useEffect(() => { api('/public').then(p => setOpen(p.signup)).catch(() => {}); }, []);
  return <div className="front"><header><Logo /><a className="btn" href="#team">Employee sign-in</a><a className="btn go" href="#owner">Owner sign-in</a></header>
    <section className="hero"><h1>Your whole shop, on one screen</h1><div><p>Stokzo is the till, stockroom and staff room for off-licences and corner shops. Sell something and the shelf, the takings and the order list all change together.</p><Buttons><a className="btn go" href="#owner">I own the shop</a><a className="btn" href="#team">I work here</a>{open && <button type="button" className="btn" id="signup" onClick={() => run('signUp')}>Start a new shop</button>}</Buttons></div><Street /></section>
    <section className="day"><h2>From first delivery to last customer</h2><ol>{DAY.map(([k, w, t, d]) => <li key={k}><div><Art svg={moment(k)} /></div><small>{w}</small><h3>{t}</h3><p>{d}</p></li>)}</ol></section>
    <section className="also"><h2>And the jobs most shops still do on paper</h2><ul>{MORE.map(([k, t, d]) => <li key={k}><Bit name={k} /><div><h3>{t}</h3><p>{d}</p></div></li>)}</ul></section>
    <Works />
    <section className="doors"><h2>One shop, two ways in</h2>
      <Way to="owner" art={ownerArt()} title="Owner" line="See and run everything, from anywhere." points={['Live sales, profit and VAT', 'Staff, permissions, hours and pay', 'Reports, records and equipment']} go="Owner sign-in" />
      <Way to="team" art={counterArt()} title="Employee" line="Only what you need for your shift." points={['Till, deliveries and stock counts', 'Clock in, clock out and check your hours', 'Download your payslips']} go="Employee sign-in" /></section>
    <section className="calm"><h2>When something goes wrong, keep selling</h2><dl>{TROUBLE.map(([k, t, d]) => <div key={k}><Art svg={trouble(k)} /><dt>{t}</dt><dd>{d}</dd></div>)}</dl></section>
    <section className="lead last"><div><h2>Open up with Stokzo</h2><p>Choose how you are signing in.</p><Buttons><a className="btn" href="#owner">I own the shop</a><a className="btn clear" href="#team">I work here</a></Buttons></div><Art svg={teamArt()} /></section>
    <footer><span>{NAME}</span><a href="#contact">Contact us</a><a href="#privacy">Privacy notice</a><small>Designed, built and supported by Ajay Reddy Gopu</small></footer></div>;
}
/** The time, on the employees' door. It also sets the hands of the clock in the picture. */
function Clock() {
  const [now, set] = useState(() => new Date()); useEffect(() => { const t = setInterval(() => set(new Date()), 5000); return () => clearInterval(t); }, []);
  useEffect(() => { const m = now.getMinutes() * 6; document.querySelector('[data-hand=m]')?.setAttribute('transform', `rotate(${m})`); document.querySelector('[data-hand=h]')?.setAttribute('transform', `rotate(${(now.getHours() % 12) * 30 + m / 12})`); }, [now]);
  return <div className="clock"><b>{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</b><span>{now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>;
}
/** The two sides of every sign-in page. */
const Sides = ({ who, home, pic, line, children }) => <div className={`login ${who}`}><aside><Logo href={home} /><div className="view">{pic}<p>{line}</p>{who === 'team' && home === '#' && <Clock />}</div></aside><main>{children}</main></div>;
/** The sign-in page for owners or employees. */
export function Door({ who }) {
  const d = DOORS[who], [error, setError] = useState(''), [code, setCode] = useState(false), [busy, setBusy] = useState(false), codeBox = useRef(null), form = useRef(null);
  useEffect(() => { if (code) codeBox.current?.focus(); }, [code]);
  /** Sign in, asking for a second code when the account needs one. */
  const enter = async e => {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api('/login', { ...Object.fromEntries(new FormData(form.current)), as: who }); if (r.needsCode) return setCode(true); await load(); S.view = firstView(); changed(); sync(); if (S.me.user.needsTwoStep) run('twoStep'); }
    catch (x) { setError(x.message); } finally { setBusy(false); }
  };
  return <Sides who={who} home="#" pic={<Art svg={who === 'team' ? counterArt() : ownerArt()} />} line={d.line}><form id="login" ref={form} onSubmit={enter}><h1>{d.title}</h1><Field label="Email" name="email" type="email" autoComplete="username" required /><Field label="Password" name="password" type="password" autoComplete="current-password" required />
    {code && <label className="field"><span>Code from your authenticator app, or a recovery code</span><input name="code" ref={codeBox} autoComplete="one-time-code" required /></label>}<div className="err" role="alert">{error}</div><button className="go" disabled={busy}>Sign in</button>
    <div className="ways"><button type="button" className="plain" id="forgot" onClick={() => A.forgot({ email: form.current.elements.email.value })}>Forgotten your password?</button><a href={`#${d.other}`}>{d.swap}</a>{who === 'team' && <label className="lang"><select aria-label="Language" value={memory.get('lang', 'en')} onChange={e => { memory.set('lang', e.target.value); changed(); }}>{Object.entries(LANGUAGES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>}<a href="#contact">Contact us</a><a href="#privacy">Privacy</a></div></form></Sides>;
}
/** The page behind a link in an email: choose a password, and a PIN when joining. */
export function LinkPage({ token, done }) {
  const [error, setError] = useState(''); useEffect(() => { history.replaceState(null, '', location.pathname); }, []); // the link never stays in the address bar or the history
  const save = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); setError(''); if (d.password !== d.again) return setError('The two passwords are different'); try { const r = await api('/use-link', { token, password: d.password, pin: d.pin || undefined }); toast('Password saved. Sign in with it now.'); done(r.door); } catch (x) { setError(x.message); } };
  return <Sides who="team" home="/" pic={<Scene name="security" />} line="Choose a password only you know."><form id="set" onSubmit={save}><h1>Choose your password</h1><p>Three random words work well, such as a colour, an animal and a place.</p><Field label="New password" name="password" type="password" autoComplete="new-password" required /><Field label="The same again" name="again" type="password" autoComplete="new-password" required /><Field label="Till PIN, only if you are new here" name="pin" type="password" inputMode="numeric" autoComplete="off" /><div className="err" role="alert">{error}</div><button className="go">Save and sign in</button></form></Sides>;
}
/** The public privacy notice. */
export function Notice() {
  const [n, set] = useState(null); useEffect(() => { api('/public').then(p => set(p.privacy)).catch(e => toast(e.message)); }, []);
  return <div className="front"><header><Logo href="#" /><a className="btn" href="#">Back</a></header>{n && <main className="paper"><h1>Privacy notice</h1><p>{n.app} is the till and staff system your shop uses. Your shop decides what it is used for. This is what it holds.</p><Holds holds={n.holds} /><h2>Your rights</h2><p>You can ask for a copy of your data, or ask for it to be corrected, deleted, or no longer used in a certain way. You can also complain. Ask the shop, or sign in and open My work. You should have an answer within {n.replyDays} days.</p><h2>Cookies</h2><p>{n.cookies}</p><h2>Contact</h2><p>{n.contact ? `Write to ${n.contact}. ` : 'Speak to the shop owner. '}If you are not happy with the answer, you can complain to the <a href={n.regulatorUrl} target="_blank" rel="noopener">{n.regulator}</a>.</p></main>}</div>;
}
/** The screen that faces the customer, kept up to date by the till beside it. */
export function Display() {
  const [v, set] = useState(null); useEffect(() => hearTill(set), []);
  return <div className="display"><header><Logo /><strong>{v?.shop}</strong></header>{v?.lines?.length ? <main><ul className="lines">{v.lines.map((l, i) => <li key={i}><div>{l.name}{l.deal && <small>{l.deal}</small>}</div><span>{l.qty}</span><div className="num">{gbp(l.total)}</div></li>)}</ul><div className="lead"><p>Total</p><h1>{gbp(v.total)}</h1></div></main> : <main className="hi"><Scene name="stock" /><h1>{v?.change ? `${gbp(v.change)} change` : v?.thanks ? 'Thank you' : 'Welcome'}</h1><p>{v?.thanks ? 'See you soon.' : `Think ${v?.looksOver ?? 25}: we may ask for ID.`}</p></main>}</div>;
}
