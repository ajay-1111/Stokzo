// The screen that faces the customer: what they are buying, what they save, how to pay, and a few things they can do themselves. It never shows anything about the shop.
import { useEffect, useRef, useState } from 'react';
import LANGUAGES from '../../../shared/languages/names.json';
import { qrPath } from '../../../shared/qr.js';
import { api } from '../lib/api.js';
import { hearTill } from '../lib/facing.js';
import { showIn } from '../lib/language.js';
import { changed, memory, useStore } from '../lib/store.js';
import { gbp, many } from '../lib/format.js';
import { Bit, Goods, Scene } from '../ui/Art.jsx';
import { Logo } from './Door.jsx';

const KEY = 'facing';
/** A QR code to scan with a phone. */
export const Qr = ({ text, label }) => { const q = qrPath(text); return <svg className="qr" viewBox={`0 0 ${q.size} ${q.size}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width={q.size} height={q.size} fill="#fff" /><path d={q.path} fill="#000" /></svg>; };
/** Join a tablet to a till with the number it shows. */
function Join({ joined }) {
  const [bad, say] = useState(''), [busy, wait] = useState(false), join = async code => { wait(true); say(''); try { const r = await api('/screen/join', { code }); memory.set(KEY, r.secret); joined(r.secret); } catch (e) { say(e.message); } finally { wait(false); } };
  useEffect(() => { const code = location.hash.match(/^#display=(\d{8})$/)?.[1]; history.replaceState(null, '', '#display'); if (code) join(code); }, []);
  return <main className="face-hi"><Scene name="setup" /><h1>Join this screen to a till</h1><p>On the till, press the name at the top, then Customer screen, then A tablet or another computer. Type the number it shows.</p><form onSubmit={e => { e.preventDefault(); join(new FormData(e.target).get('code')); }}><label className="field"><span>Number from the till</span><input name="code" inputMode="numeric" autoComplete="off" required /></label><button className="go" disabled={busy}>Join</button></form>{bad && <p className="bad" role="alert">{bad}</p>}<p className="muted">On a second monitor beside the till there is nothing to type. Start a sale and this page changes by itself.</p></main>;
}
/** What the till is showing: straight from the till on the same computer, or through the server on a tablet. */
function useTill() {
  const [secret, set] = useState(() => memory.get(KEY)), [show, see] = useState(null), [lost, lose] = useState(false), link = useRef({ say() {} }), turn = useRef(0);
  useEffect(() => {
    if (!secret) { const h = hearTill(see); link.current = h; return h.stop; }
    let on = true, timer, tries = 0; turn.current = 0;
    const look = async said => { try { const r = await api('/screen', { secret, turn: turn.current, said }); if (!on) return; tries = 0; lose(false); turn.current = r.turn; if (r.show !== undefined) see(r.show); } catch (e) { if (!on) return; if (e.status === 401) { memory.drop(KEY); set(null); see(null); return; } lose(++tries > 3); if (said) throw e; } }; const again = async () => { await look().catch(() => {}); if (on) timer = setTimeout(again, 1000); };
    again(); link.current = { say: v => look(v).catch(() => {}) }; return () => { on = false; clearTimeout(timer); };
  }, [secret]);
  return { secret, set, show, lost, say: v => link.current.say(v) };
}
/** Keep a tablet awake while it is in use. */
function useAwake() { useEffect(() => { let lock; const ask = () => { if (!document.hidden) navigator.wakeLock?.request('screen').then(l => { lock = l; }, () => {}); }; ask(); document.addEventListener('visibilitychange', ask); return () => { document.removeEventListener('visibilitychange', ask); lock?.release?.(); }; }, []); }

/** Offers, one at a time, while nobody is being served. */
function Welcome({ v }) {
  const [at, turn] = useState(0), list = v?.slides ?? []; useEffect(() => { if (list.length < 2) return; const t = setInterval(() => turn(n => n + 1), 6000); return () => clearInterval(t); }, [list.length]); const s = list[at % (list.length || 1)];
  return <main className="face-hi"><h1>{v?.words || 'Welcome'}</h1>{s ? <div className="offer-now" key={s.name}><Goods p={s} /><div><small>Offer today</small><h2 translate="no">{s.name}</h2><p className="price">{s.words[0]} for {gbp(s.words[1])}</p>{s.was != null && <p>{gbp(s.was)} each</p>}</div></div> : <Scene name="stock" />}<p className="think"><Bit name="id" />Think {v?.looksOver ?? 25}. We may ask for ID.</p></main>;
}
/** One thing in the basket. */
const Row = ({ l, ask }) => <li className={l.newest ? 'newest' : ''}>{l.p ? <Goods p={l.p} /> : <Bit name="receipt" />}<div><span translate="no">{l.name}</span><small>{l.qty !== '' && l.each != null && l.qty > 1 ? `${l.qty} x ${gbp(l.each)}` : l.qty !== '' && l.each == null ? l.qty : ''}{l.deal && <b className="deal"> {l.deal}</b>}{l.cut && <b className="deal"> Reduced to clear</b>}</small></div><div className="num">{l.was > l.total && <s>{gbp(l.was)}</s>}{gbp(l.total)}</div><button type="button" className="plain" aria-label={`Something is wrong with ${l.name}`} onClick={ask}>Not right?</button></li>;
/** How the total is made up. */
const Sums = ({ v }) => <dl className="sums"><div><dt>{many(v.items, 'item')}</dt><dd>{gbp(v.before)}</dd></div>{v.saved > 0 && <div className="less"><dt>Offers</dt><dd>-{gbp(v.saved)}</dd></div>}{v.points?.off > 0 && <div className="less"><dt>Your points</dt><dd>-{gbp(v.points.off)}</dd></div>}{v.deposit > 0 && <div><dt>Bottle and can deposits, which you get back</dt><dd>{gbp(v.deposit)}</dd></div>}{v.charity?.given && <div><dt>Charity. Thank you</dt><dd>{gbp(v.charity.given)}</dd></div>}</dl>;
/** Boxes for a phone number or an email address, typed by the customer so they never say it out loud. */
function Ask({ kind, done, send }) {
  return <form className="face-ask" onSubmit={e => { e.preventDefault(); const f = new FormData(e.target).get('v').trim(); if (f) { send(kind === 'phone' ? { say: 'phone', phone: f } : { say: 'receipt', how: 'email', email: f }); done(); } }}><label className="field"><span>{kind === 'phone' ? 'Your phone number, to find your points' : 'Your email, for this receipt only'}</span><input name="v" type={kind === 'phone' ? 'tel' : 'email'} autoComplete="off" required autoFocus maxLength="100" /></label><div className="notes"><button className="go">Done</button><button type="button" onClick={done}>Cancel</button></div></form>;
}
/** What the customer can do for themselves. */
function SelfHelp({ v, say }) {
  const [open, set] = useState(null), [told, tell] = useState(''), send = x => { say(x); if (x.say !== 'charity') tell(x.say === 'receipt' && x.how === 'email' ? 'Your receipt will be emailed' : x.say === 'phone' ? 'Looking for your points' : 'Thank you. We have told the person serving you'); }; useEffect(() => { if (!told) return; const t = setTimeout(() => tell(''), 5000); return () => clearTimeout(t); }, [told]);
  if (open) return <Ask kind={open} done={() => set(null)} send={send} />;
  return <div className="face-help">{told && <p role="status">{told}</p>}{v.near.map(n => <button type="button" key={n.name} className="near" onClick={() => send({ say: 'want', name: `${n.qty} for ${gbp(n.price)}, ${n.name}`, productId: n.productId ?? 1 })}><Bit name="basket" /><span><b>Add 1 more and save {gbp(n.save)}</b><small translate="no">{n.name}, {n.qty} for {gbp(n.price)}</small></span></button>)}
    {v.points ? <p className="points"><b translate="no">{v.points.name}</b>, you have {v.points.have} points{v.points.earns > 0 && `, and get ${v.points.earns} more today`}.</p> : null}
    <div className="notes">{v.askPoints && <button type="button" onClick={() => set('phone')}>Add my points</button>}{v.charity && <button type="button" aria-pressed={!!v.charity.given} onClick={() => send({ say: 'charity', yes: !v.charity.given })}>{v.charity.given ? 'Take off the charity' : `Round up ${v.charity.ask}p for charity`}</button>}{v.askReceipt && v.receipt !== 'email' && <button type="button" onClick={() => set('email')}>Email my receipt</button>}{!v.receipt && <button type="button" onClick={() => send({ say: 'receipt', how: 'none' })}>No receipt</button>}<button type="button" onClick={() => send({ say: 'help' })}>I have a question</button></div></div>;
}
/** While paying: one clear thing to do. */
function Paying({ v }) {
  if (v.stage === 'card') return <div className="face-pay"><Bit name="reader" /><h2>Pay by card</h2><p className="price">{gbp(v.due)}</p><p>Tap, insert or swipe on the card machine.</p></div>;
  if (v.stage === 'wait') return <div className="face-pay"><Bit name="reader" /><h2>Just a moment</h2><p>We are checking with your bank. Please do not pay again.</p></div>;
  if (v.stage === 'declined') return <div className="face-pay"><Bit name="card" /><h2>That card did not go through</h2><p>You have not been charged. Try another card, or pay another way.</p></div>;
  if (v.stage === 'age') return <div className="face-pay"><Bit name="id" /><h2>Can we see your ID?</h2><p>We ask everybody who looks under {v.looksOver}. A passport, driving licence or PASS card is fine.</p></div>;
  if (v.stage === 'id') return <div className="face-pay"><h2>Prove your age with your phone</h2><Qr text={v.link} label="Code to prove your age" /><p>Scan this with your digital ID app. We only learn that you are old enough.</p></div>;
  const left = v.given == null ? null : v.given - v.due; return <div className="face-pay"><Bit name="cash" /><h2>Pay with cash</h2><p className="price">{gbp(v.due)}</p>{left != null && v.given !== v.due && <p>{left > 0 ? `You gave ${gbp(v.given)}. Your change is ${gbp(left)}` : `You gave ${gbp(v.given)}. ${gbp(-left)} left to pay`}</p>}</div>;
}
/** Thank you, and the change. */
const Thanks = ({ v }) => <main className="face-hi"><Scene name="stock" /><h1>{v.change ? `${gbp(v.change)} change` : 'Thank you'}</h1>{v.savedNow > 0 && <p className="price">You saved {gbp(v.savedNow)} today</p>}{v.pointsNow != null && <p>You have {v.pointsNow} points.</p>}{v.receipt === 'email' && <p>Your receipt is on its way.</p>}<p>{v.change ? 'Thank you. See you soon.' : 'See you soon.'}</p></main>;
/** The whole screen. */
export function Facing() {
  useStore(); useAwake(); const t = useTill(), v = t.show, [waited, wait] = useState(false), [big, grow] = useState(memory.get('facingBig', false)), [lang, talk] = useState('en'), list = useRef(null); useEffect(() => { const x = setTimeout(() => wait(true), 1500); return () => clearTimeout(x); }, []); useEffect(() => { document.title = 'Customer screen'; }, []);
  const choose = l => { talk(l); showIn(l).then(changed); }, n = v?.lines?.length ?? 0, over = v?.stage === 'done' || v?.stage === 'idle'; useEffect(() => { list.current?.querySelector('.newest')?.scrollIntoView({ block: 'nearest' }); }, [n, v?.total]); useEffect(() => { if (v?.stage === 'idle' && lang !== 'en') choose('en'); }, [v?.stage]); // the next customer starts in English
  const hear = () => { speechSynthesis.cancel(); speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(`${many(v.items, 'item')}. ${v.saved ? `You save ${gbp(v.saved)}. ` : ''}The total is ${gbp(v.total)}.`), { lang: 'en-GB' })); };
  if (!t.secret && !v && waited) return <div className="face"><header><Logo /></header><Join joined={t.set} /></div>;
  return <div className={'face' + (big ? ' larger' : '')}><header><Logo /><strong translate="no">{v?.shop}</strong><div className="notes">{n > 0 && 'speechSynthesis' in window && <button type="button" onClick={hear}>Hear the total</button>}<button type="button" aria-pressed={big} onClick={() => { grow(!big); memory.set('facingBig', !big); }}>Bigger words</button><select aria-label="Language" value={lang} onChange={e => choose(e.target.value)}>{Object.entries(LANGUAGES).map(([k, name]) => <option key={k} value={k} lang={k}>{name}</option>)}</select></div></header>{t.lost && <p className="net" role="status">The till cannot be reached. Please look at the till.</p>}
    {!v || (over && v.stage === 'idle') ? <Welcome v={v} /> : over ? <Thanks v={v} /> : <main className="face-shop"><section aria-label="What you are buying"><ul ref={list} tabIndex={0}>{v.lines.map((l, i) => <Row key={`${l.name}${i}`} l={l} ask={() => t.say({ say: 'wrong', line: i })} />)}</ul></section><section aria-label="What you pay"><Sums v={v} /><div className="lead face-total"><span>{v.total < 0 ? 'We pay you' : 'To pay'}</span><b aria-live="polite">{gbp(Math.abs(v.total))}</b>{v.saved + (v.points?.off ?? 0) > 0 && <small>You save {gbp(v.saved + (v.points?.off ?? 0))}</small>}</div>{v.stage === 'shopping' ? <SelfHelp v={v} say={t.say} /> : <Paying v={v} />}</section></main>}</div>;
}
