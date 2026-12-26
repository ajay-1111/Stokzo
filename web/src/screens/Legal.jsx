// Pages anybody may read: the terms and other legal pages, and whether Stokzo is running.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { day, when } from '../lib/format.js';
import { Logo } from './Door.jsx';

/** Words with **bold** parts. */
const Words = ({ t }) => t.split(/(\*\*[^*]+\*\*)/).map((w, i) => (w.startsWith('**') ? <b key={i}>{w.slice(2, -2)}</b> : w));
/** A page written in a few simple marks: headings, lists, quotes and paragraphs. Nothing in it is ever treated as code. */
export function Page({ body }) {
  const out = []; for (const part of body.split(/\n{2,}/)) { const l = part.split('\n'); if (l[0].startsWith('## ')) { out.push(['h2', l.shift().slice(3)]); if (!l.length) continue; } if (l.every(x => /^\d+\. |^- /.test(x))) out.push(['ul', l.map(x => x.replace(/^(\d+\. |- )/, ''))]); else if (l.every(x => x.startsWith('>'))) out.push(['quote', l.map(x => x.slice(1).trim()).join(' ')]); else for (const g of l.join('\n').split(/\n(?=- )/)) out.push(g.startsWith('- ') ? ['ul', [g.slice(2)]] : ['p', g.replaceAll('\n', ' ')]); }
  return out.map(([k, v], i) => (k === 'h2' ? <h2 key={i}>{v}</h2> : k === 'ul' ? <ul key={i}>{v.map(x => <li key={x}><Words t={x} /></li>)}</ul> : k === 'quote' ? <blockquote key={i}>{v}</blockquote> : <p key={i}><Words t={v} /></p>));
}
/** The frame round a public page. */
const Paper = ({ children }) => <div className="front"><header><Logo href="#" /><a className="btn" href="#">Back</a></header><main className="paper">{children}</main></div>;
/** One legal page, or the list of them. */
export function Legal({ page }) {
  const [d, set] = useState(null), [bad, say] = useState(''); useEffect(() => { set(null); say(''); api(`/legal${page ? `?page=${encodeURIComponent(page)}` : ''}`).then(set, e => say(e.message)); scrollTo(0, 0); }, [page]);
  return <Paper>{bad && <p className="bad">{bad}</p>}{d && <>{d.draft && <p className="draft" role="note"><b>Draft.</b> A solicitor has not approved these words yet. Nobody is asked to accept them.</p>}{d.pages ? <><h1>Legal</h1><ul className="plainlist legal">{d.pages.map(p => <li key={p.key}><a href={p.key === 'privacy' ? '#privacy' : `#legal=${p.key}`}>{p.title}</a><br /><span className="muted">{p.about}</span></li>)}</ul></> : <><h1>{d.title}</h1><p className="muted">{d.about} Version {d.version}{d.approvedOn && !d.draft ? `, ${day(d.approvedOn)}` : ''}.</p><Page body={d.body} /><p><a href="#legal">All legal pages</a></p></>}</>}</Paper>;
}
/** Is it running? It looks again by itself. */
export function Status() {
  const [s, set] = useState(null), [news, tell] = useState([]); useEffect(() => { const look = () => { fetch('/api/status').then(r => r.json()).then(set, () => set({ ok: false, parts: [{ name: 'Connection to Stokzo', ok: false }], at: new Date().toISOString() })); api('/help').then(h => tell(h.news), () => {}); }; look(); const t = setInterval(look, 30000); return () => clearInterval(t); }, []);
  return <Paper>{s && <><h1>{s.ok ? 'Everything is running' : 'Something is not right'}</h1><p className="muted">Checked {when(s.at)}. This page looks again by itself.</p><ul className="health">{s.parts.map(p => <li key={p.name} className={p.ok ? 'ok' : 'bad'}>{p.name}</li>)}</ul>{news.map(n => <div key={n.id}><h2>{n.title}</h2><p>{n.body}</p></div>)}{!s.ok && <p>Your till can keep selling for cash, or on a separate card machine. The sales send themselves later.</p>}<p><a href="#contact">Tell us about a problem</a></p></>}</Paper>;
}
