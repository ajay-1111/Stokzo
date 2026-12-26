// A conversation on a ticket: what everybody wrote, what happened in between, and a box to reply. Used by customers and by the support desk.
import { useEffect, useRef, useState } from 'react';
import { when } from '../lib/format.js';
import { shrink } from '../lib/photo.js';
import { Bit } from './Art.jsx';

/** A picture somebody sent. It is fetched only when wanted. */
function Photo({ id, get }) { const [src, set] = useState(''), [bad, say] = useState(false); return src ? <a className="shot" href={src} download={`picture-${id}`}><img src={src} alt="Picture sent with this message" /></a> : <button type="button" onClick={() => get(id).then(r => set(r.data), () => say(true))}>{bad ? 'Could not load it. Try again' : 'Show picture'}</button>; }
/** Everything so far. `me` is the side that is reading, so their own words are on the right. */
export function Lines({ lines, me, getFile }) {
  const end = useRef(null), last = lines.at(-1)?.id; useEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight; }, [last]);
  return <ol className="talk" ref={end} tabIndex={0} aria-label="Conversation">{lines.map(l => (l.kind === 'message' || l.kind === 'note' ? <li key={l.id} className={`${l.who === me ? 'mine' : 'theirs'}${l.hidden ? ' hidden-note' : ''}`}><small>{l.hidden ? 'Private note, ' : ''}{l.name}, {when(l.at)}</small><p translate="no">{l.body}</p>{l.files.map(f => <Photo key={f} id={f} get={getFile} />)}</li>
    : <li key={l.id} className={`step ${l.kind}`}><small>{when(l.at)}{l.kind === 'fix' ? `, ${l.name}` : ''}</small><span>{l.body}</span></li>))}</ol>;
}
/** The box to write in. `send` gets the words and any pictures. More buttons can sit beside Send. `words` fills the box from outside. */
export function Writer({ send, label = 'Your message', most, button = 'Send', words, children }) {
  const [text, type] = useState(''), [files, pick] = useState([]), [busy, wait] = useState(false), [bad, say] = useState(''), file = useRef(null); useEffect(() => { if (words) type(words.text); }, [words]);
  /** Add pictures, made small first. */
  const add = async list => { say(''); try { const next = []; for (const f of list) next.push(await shrink(f, most)); pick(old => [...old, ...next].slice(0, 6)); } catch (e) { say(e.message); } file.current.value = ''; };
  /** Send it. What was typed stays if it fails. */
  const go = async (e, more) => { e?.preventDefault(); if (busy || !text.trim()) return; wait(true); say(''); try { await send({ body: text.trim(), files, ...more }); type(''); pick([]); } catch (x) { say(x.message); } finally { wait(false); } };
  return <form className="writer" onSubmit={go}><label className="field"><span>{label}</span><textarea name="body" rows={3} value={text} maxLength="4000" onChange={e => type(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(e); }} /></label>
    {files.length > 0 && <div className="shots">{files.map((f, i) => <button type="button" key={i} aria-label="Remove this picture" onClick={() => pick(files.filter((_, k) => k !== i))}><img src={f} alt="" /></button>)}</div>}{bad && <p className="bad" role="alert">{bad}</p>}
    <div className="notes"><button className="go" disabled={busy || !text.trim()}>{button}</button><label className="btn"><input type="file" className="unseen" ref={file} accept="image/*" multiple onChange={e => add([...e.target.files])} />Add a picture</label>{children?.(go, busy || !text.trim())}</div></form>;
}
/** Stars to score how it went. */
export const Stars = ({ now, pick }) => <fieldset className="stars"><legend>{now ? 'Thank you. Your score:' : 'How did we do?'}</legend>{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} aria-label={`${n} out of 5`} aria-pressed={n === now} className={n <= (now ?? 0) ? 'lit' : ''} onClick={() => pick(n)}>★</button>)}</fieldset>;
/** When nothing has been said yet. */
export const Quiet = ({ children }) => <div className="none"><Bit name="people" /><p>{children}</p></div>;
