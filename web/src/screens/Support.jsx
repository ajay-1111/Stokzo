// Getting help: the contact page, a ticket opened from an email, live chat for visitors, and the Help screen inside a shop.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { S, memory, rank, refresh, toast, useStore } from '../lib/store.js';
import { when } from '../lib/format.js';
import { find as findIn } from '../../../shared/search.js';
import { ask } from '../ui/Dialog.jsx';
import { Lines, Stars, Writer } from '../ui/Talk.jsx';
import { Area, Buttons, Check, Field, Panel, Row, Select, Table, Top } from '../ui/controls.jsx';
import { Scene } from '../ui/Art.jsx';
import { installed } from '../lib/install.js';
import { deviceWords } from '../lib/look.js';
import { Logo } from './Door.jsx';

const CHAT = 'chat-ticket';
/** Things that save support asking: which screen, what device, and the last fault. Nothing about anybody. */
const facts = () => ({ screen: S.me ? S.cameFrom ?? S.view : location.hash || 'home', page: location.pathname, browser: deviceWords(), size: `${innerWidth} x ${innerHeight}`, online: S.online ? 'Connected' : 'No connection', waiting: String(S.queue.length), fault: S.fault ?? '', installed: installed() ? 'Yes' : 'No' });
/** What the contact page and the chat need to know, fetched once and then now and then. */
export function useHelp(seconds = 60) { const [h, set] = useState(null); useEffect(() => { let on = true; const look = () => api('/help').then(x => on && set(x)).catch(() => {}); look(); const t = setInterval(look, seconds * 1000); return () => { on = false; clearInterval(t); }; }, [seconds]); return h; }
/** Answers that already exist, found as somebody types. */
function Answers({ list, q }) { const { items } = q.trim().length > 2 ? findIn(q, list, { read: a => `${a.title} ${a.body}` }) : { items: list }, few = items.slice(0, 5); return few.length > 0 && <div className="answers"><h3>{q.trim() ? 'This may help' : 'Common questions'}</h3>{few.map(a => <details key={a.id}><summary>{a.title}</summary><p>{a.body}</p></details>)}</div>; }
/** Faults and planned work, so nobody has to ask about them. */
const Known = ({ news }) => news?.map(n => <div key={n.id} className={`note-bar ${n.kind}`} role="status"><b>{n.title}</b> {n.body}</div>);
/** The words at the top of a public page. */
const Bar = () => <header><Logo href="#" /><a className="btn" href="#">Back</a></header>;

/** The contact page. */
export function Contact() {
  const h = useHelp(), [q, type] = useState(''), [busy, wait] = useState(false), [bad, say] = useState(''), [sent, done] = useState(null);
  const send = async e => { e.preventDefault(); if (busy) return; wait(true); say(''); const f = Object.fromEntries(new FormData(e.target)); try { done(await api('/contact', { ...f, facts: facts() })); scrollTo(0, 0); } catch (x) { say(x.message); } finally { wait(false); } };
  return <div className="front"><Bar /><main className="contact"><section className="lead-in"><div><h1>Contact us</h1><p>Tell us what you need. Every message gets a ticket number, and we answer by email.</p>{h && <p className="muted">{h.online ? 'Somebody is here now. You can also use live chat.' : `Support hours: ${h.hours}.`}</p>}</div><Scene name="support" /></section><Known news={h?.news} />
    {sent ? <section className="panel" aria-live="polite"><h2>Thank you. We have it.</h2><p>Your ticket number is</p><div className="big">{sent.ref}</div><p>We have sent you an email with a link to follow it and add anything else.</p><Buttons>{sent.token && <a className="btn go" href={`#ticket=${sent.token}`}>Open my ticket</a>}<a className="btn" href="#">Back to the start</a></Buttons></section>
      : <form className="panel" id="contact" onSubmit={send}><Row><Field label="Your name" name="name" required maxLength="80" autoComplete="name" /><Field label="Email address" name="email" type="email" required autoComplete="email" /></Row><Row><Field label="Shop name (if you have one)" name="shopName" maxLength="120" autoComplete="organization" /><Field label="Shop ID (if you know it)" name="shopId" maxLength="20" inputMode="numeric" autoComplete="off" /></Row><p className="muted">Your shop ID is on the Help screen inside Stokzo.</p>
        {h && <Select label="What is it about?" name="kind" options={Object.entries(h.kinds)} value="question" />}<label className="field"><span>Your message</span><textarea name="message" rows={6} required maxLength="4000" value={q} onChange={e => type(e.target.value)} /></label>{h && q.trim().length > 2 && <Answers list={h.answers} q={q} />}
        <label className="unseen" aria-hidden="true">Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label>{bad && <p className="bad" role="alert">{bad}</p>}<button className="go" disabled={busy}>Send</button><p className="muted">We use these details only to answer you. <a href="#privacy">Privacy notice</a>. Never send a password, a PIN or a card number.</p></form>}
    {!sent && h?.answers.length > 0 && !q.trim() && <section className="panel"><Answers list={h.answers} q="" /></section>}</main></div>;
}
/** Follow one ticket: fetch it now and every few seconds, and look again after writing. */
function useTicket(get) { const [t, set] = useState(null), [bad, say] = useState(''), [n, again] = useState(0), pace = t?.chatSeconds ?? 5; useEffect(() => { let on = true; const look = () => { if (!document.hidden) get().then(x => on && set(x), e => on && !t && say(e.message)); }; look(); const id = setInterval(look, pace * 1000); return () => { on = false; clearInterval(id); }; }, [n, pace]); return { t, bad, look: () => again(x => x + 1) }; }
/** A ticket with everything the customer can do. `call` sends something about it. */
function Ticket({ t, call, getFile, look, owner }) {
  const over = ['solved', 'closed'].includes(t.status), act = async (d, words) => { await call(d); if (words) toast(words); look(); };
  return <section className="panel ticket"><h2>{t.ref}: {t.subject}</h2><p><span className="tag">{t.stage}</span> <span className="muted">{t.kind}, started {when(t.at)}</span></p><Lines lines={t.lines} me="customer" getFile={getFile} />
    {over && <Stars now={t.stars} pick={n => act({ do: 'rate', stars: n }, 'Thank you')} />}{t.status === 'closed' ? <p className="muted">This ticket is closed. If you need more help, start a new one.</p> : <Writer most={1500000} label={t.status === 'solved' ? 'Not right? Write here and it opens again' : 'Write a reply'} send={m => act({ do: 'say', ...m })} />}
    {t.status !== 'closed' && <div className="ways">{t.inShop && owner && <Check key={String(t.allowFix)} name="allow" on={t.allowFix}>Support may make changes in my shop for this ticket</Check>}<button type="button" className="plain" onClick={async () => { if (await ask({ title: 'Close this ticket?', pic: 'people', ok: 'Close it', cancel: 'Keep it open', body: <p>Only do this if you no longer need help.</p> })) act({ do: 'close' }, 'Closed'); }}>I no longer need help</button></div>}</section>;
}
/** A ticket opened from the link in an email. */
export function TicketPage({ token }) {
  const call = d => api('/ticket', { token, ...d }), { t, bad, look } = useTicket(() => call({})); return <div className="front"><Bar /><main className="contact">{t ? <Ticket t={t} call={call} look={look} getFile={id => call({ do: 'file', id })} /> : <section className="panel"><p role="status">{bad || 'Loading'}</p>{bad && <a className="btn go" href="#contact">Contact us</a>}</section>}</main></div>;
}

/** Live chat for somebody who is not signed in. The ticket is remembered on this device until the chat ends. */
export function ChatBox() {
  const h = useHelp(), [open, show] = useState(false), [token, keep] = useState(() => memory.get(CHAT)); if (!h || (!h.online && !token)) return null;
  const end = () => { memory.drop(CHAT); keep(null); show(false); };
  return <aside className="chat" aria-label="Live chat">{open && <div className="panel"><div className="chat-top"><h2>Live chat</h2><button type="button" className="plain" onClick={() => show(false)}>Hide</button></div>{token ? <Chatting token={token} end={end} /> : <ChatStart h={h} go={t => { memory.set(CHAT, t); keep(t); }} />}</div>}<button type="button" className="go" aria-expanded={open} onClick={() => show(!open)}>{open ? 'Hide chat' : token ? 'Back to my chat' : 'Chat with us'}</button></aside>;
}
/** Who they are, before the first message. */
function ChatStart({ h, go }) {
  const [bad, say] = useState(''), [busy, wait] = useState(false), [q, type] = useState(''); const start = async e => { e.preventDefault(); if (busy) return; wait(true); say(''); try { go((await api('/contact', { ...Object.fromEntries(new FormData(e.target)), chat: true, facts: facts() })).token); } catch (x) { say(x.message); wait(false); } };
  return <form onSubmit={start}><Field label="Your name" name="name" required maxLength="80" autoComplete="name" /><Field label="Email, in case we lose each other" name="email" type="email" required autoComplete="email" /><Field label="Shop name (optional)" name="shopName" maxLength="120" /><label className="field"><span>How can we help?</span><textarea name="message" rows={3} required maxLength="4000" value={q} onChange={e => type(e.target.value)} /></label>{q.trim().length > 2 && <Answers list={h.answers} q={q} />}{bad && <p className="bad" role="alert">{bad}</p>}<button className="go" disabled={busy}>Start chat</button></form>;
}
/** The chat itself. */
function Chatting({ token, end }) {
  const call = d => api('/ticket', { token, ...d }), { t, bad, look } = useTicket(() => call({})); if (!t) return <p>{bad || 'Loading'}{bad && <button type="button" onClick={end}>Start again</button>}</p>;
  return <><p className="muted">{t.ref}. {t.online ? 'Somebody is here.' : 'Nobody is here right now. We will answer by email.'}</p><Lines lines={t.lines} me="customer" getFile={id => call({ do: 'file', id })} />{t.status === 'closed' ? <button type="button" className="go" onClick={end}>Start a new chat</button> : <><Writer most={1500000} send={async m => { await call({ do: 'say', ...m }); look(); }} /><button type="button" className="plain" onClick={async () => { await call({ do: 'close' }).catch(() => {}); end(); }}>End chat</button></>}</>;
}

/** Ask for help from inside a shop. */
const askForm = (h, chat) => ask({ title: chat ? 'Start a live chat' : 'Ask for help', pic: 'people', wide: true, ok: chat ? 'Start chat' : 'Send', body: <>{!chat && <><Select label="What is it about?" name="kind" options={Object.entries(h.kinds)} value="problem" /><Field label="In a few words" name="subject" required maxLength="100" /></>}<Area label={chat ? 'How can we help?' : 'What happened, and what did you expect?'} name="message" rows={5} />{!S.me.user.hasEmail && <Field label="Email address for the answer" name="email" type="email" required />}{!chat && <Check name="stopped">We cannot sell anything right now</Check>}{rank(S.me.user) > 2 && <Check name="allowFix">Support may make changes in my shop for this ticket</Check>}<p className="muted">We send which screen you were on and what device this is. Never type a password, PIN or card number.</p></>, save: f => api('/support', { ...f, stopped: !!f.stopped, allowFix: !!f.allowFix, chat, facts: facts() }) });
/** The Help screen. */
export function Help() {
  useStore(); const [h, set] = useState(null), [q, type] = useState(''), [bad, say] = useState(''), at = Number(S.tab) || null; useEffect(() => { let on = true; const look = () => api('/support').then(x => on && set(x), e => on && say(e.message)); look(); const t = setInterval(look, 20000); return () => { on = false; clearInterval(t); }; }, [S.tick, at]);
  /** Open a ticket, or go back to the list. */
  const go = id => { S.tab = id ? String(id) : undefined; refresh(); }; const start = async chat => { const r = await askForm(h, chat); if (r?.id) { go(r.id); toast(chat ? 'You are through' : `Sent. Your ticket is ${r.ref}`); } };
  if (!h) return <p className="muted">{bad || 'Loading'}</p>; if (at) return <><p><button type="button" onClick={() => go(null)}>All tickets</button></p><ShopTicket key={at} id={at} /></>;
  return <><Top title="Help" pic="support" line={h.online ? 'Somebody is here now.' : `Support hours: ${h.hours}.`}><button type="button" className="go" id="ask-help" onClick={() => start(false)}>Ask for help</button>{h.online && <button type="button" id="ask-chat" onClick={() => start(true)}>Live chat</button>}</Top><Known news={h.news} />
    <Panel title="Your tickets"><Table heads={['Ticket', 'Stage', 'Last change', '']} rows={h.tickets.map(t => [<><b>{t.ref}</b>{t.answer && <span className="tag"> New answer</span>}<br /><span className="muted">{t.subject}</span></>, t.stage, when(t.changedAt), <button type="button" data-ticket={t.id} onClick={() => go(t.id)}>Open</button>])} none="No tickets. When you ask for help, it shows here with every reply." pic="people" /></Panel>
    <Panel title="Look for an answer"><Field label="What do you want to do?" name="q" type="search" onChange={e => type(e.target.value)} />{h.answers.length ? <Answers list={h.answers} q={q} /> : <p className="muted">Answers will show here.</p>}</Panel>
    <Panel pic="shield" title="When support looks inside your shop"><p>Your shop ID is <b>{h.shopId}</b>. Support can look inside only for a ticket or a stated reason, for a short time. They never see passwords, PINs, card keys, pay or your customers’ details. They change nothing unless you allow it on a ticket.</p>{rank(S.me.user) > 2 && <Table heads={['When', 'Why']} rows={h.visits.map(v => [when(v.at), v.reason])} none="Nobody from support has looked inside." />}</Panel></>;
}
/** One of the shop's tickets. */
function ShopTicket({ id }) { const { t, bad, look } = useTicket(() => api(`/support/ticket?id=${id}`)), call = d => (d.do === 'say' ? api('/support/say', { ...d, id }) : api('/support/change', { ...d, id })); return t ? <div onChange={e => { if (e.target.name === 'allow') call({ do: e.target.checked ? 'allow' : 'stop' }).then(() => { toast('Saved'); look(); }, x => toast(x.message)); }}><Ticket t={t} call={call} look={look} owner={rank(S.me.user) > 2} getFile={f => api(`/support/file?id=${f}`)} /></div> : <p className="muted">{bad || 'Loading'}</p>; }
/** News from us, at the top of every screen, until it is put away on this device. */
export function News() { useStore(); const gone = memory.get('news', []), list = (S.me?.news ?? []).filter(n => !gone.includes(n.id)); return list.map(n => <div key={n.id} className={`note-bar ${n.kind}`} role="status"><span><b>{n.title}</b> {n.body}</span><button type="button" className="plain" onClick={() => { memory.set('news', [...gone, n.id].slice(-50)); refresh(); }}>Hide</button></div>); }
