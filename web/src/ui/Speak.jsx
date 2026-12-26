// Talk to Stokzo: say it or type it, see exactly what will happen, then say yes.
import { useEffect, useRef, useState } from 'react';
import { api, refreshProducts } from '../lib/api.js';
import { A } from '../lib/actions.js';
import { add, addLine } from '../lib/basket.js';
import { S, byId, memory, refresh, toast } from '../lib/store.js';
import { VIEWS } from '../screens/views.js';
import { Icon } from './Art.jsx';

const Listener = window.SpeechRecognition ?? window.webkitSpeechRecognition;
/** Things people can try. */
const TRY = ['Add 24 cola', 'How many Merlot are left?', '3 milk out of date', 'What is running low?', 'How much have we taken today?', 'Drinks fridge is 4 degrees'];
/** Turn speech into words, on the device itself when the browser can. Returns a function that stops. */
async function listen({ heard, done, bad }) {
  const r = new Listener(); r.lang = 'en-GB'; r.interimResults = true; r.maxAlternatives = 1; try { if (Listener.available && await Listener.available({ langs: ['en-GB'], processLocally: true }) === 'available') r.processLocally = true; } catch { /* an older browser */ }
  r.onresult = e => { const words = [...e.results].map(x => x[0].transcript).join(' ').trim(); heard(words); if (e.results[e.results.length - 1].isFinal) done(words); }; r.onerror = e => bad({ 'not-allowed': 'The microphone is blocked. Allow it in the browser, or type instead.', 'no-speech': 'I did not hear anything. Press the microphone and try again.', 'audio-capture': 'No microphone was found. Type instead.', network: 'Your browser could not turn that into words. Type instead.' }[e.error] ?? 'That did not work. Type instead.'); r.onend = () => done(null); r.start(); return () => r.abort();
}
/** Say an answer out loud, if this device was asked to. */
const speak = words => { if (!memory.get('speak', false) || !('speechSynthesis' in window)) return; speechSynthesis.cancel(); speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(words), { lang: 'en-GB' })); };
/** What will happen, with a way to choose a different product. */
function Plan({ plan, pick, yes, no, busy }) {
  const [note, set] = useState(''); return <div className="said plan"><h2>{plan.title}</h2><ul>{plan.lines.map(l => <li key={l}>{l}</li>)}</ul>{plan.items.map((i, n) => i.others.length > 0 && <label className="field" key={n}><span>{i.sure ? 'Not that one?' : 'Is this the right one?'}</span><select value={i.id} onChange={e => pick(n, Number(e.target.value))}>{[i, ...i.others].map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
    {plan.note && <label className="field"><span>What did you do about it?</span><input value={note} onChange={e => set(e.target.value)} maxLength="300" /></label>}<div className="notes"><button type="button" className="go" id="say-yes" disabled={busy || (plan.note && !note.trim())} onClick={() => yes(note)}>Yes, do it</button><button type="button" onClick={no}>No</button></div></div>;
}
/** The box, the microphone and the answer. */
export function Speak({ close }) {
  const [text, type] = useState(''), [r, set] = useState(null), [on, hear] = useState(false), [bad, say] = useState(''), [busy, wait] = useState(false), [loud, louder] = useState(memory.get('speak', false)), stop = useRef(null), now = useRef(null), picks = useRef({}); now.current = r; useEffect(() => () => { stop.current?.(); window.speechSynthesis?.cancel(); }, []);
  /** Do what was agreed, one step at a time, with the same requests the buttons use. */
  const yes = async note => { const { plan } = now.current; wait(true); say(''); let n = 0; try { for (const b of plan.basket ?? []) { const p = byId(b.id); if (p.soldBy === 'weight') addLine({ productId: p.id, name: p.name, grams: b.qty, price: p.price }); else add(p, b.qty); } for (const s of plan.steps) { await api(s.path, note ? { ...s.body, note } : s.body); n++; } if (plan.steps.length) { await refreshProducts().catch(() => {}); refresh(); } toast(plan.done); speak(plan.done); set({ answer: `${plan.done}. What next?` }); type(''); if (plan.basket) { close(); if (S.view !== 'till') A.go({ view: 'till' }); } } catch (e) { say(n ? `${n} of ${plan.steps.length} done, then: ${e.message}` : e.message); } finally { wait(false); } };
  /** Send the words and show the answer. A yes or no to a plan is understood too. */
  const ask = async words => {
    const w = words.trim(); if (!w || busy) return; const plan = now.current?.plan; if (plan && !plan.note && /^(yes|yeah|yep|ok|okay|do it|yes please|confirm)\b/i.test(w)) return yes(); if (plan && /^(no|nope|cancel|stop)\b/i.test(w)) return set(null);
    wait(true); say(''); picks.current = {}; try { const a = await api('/talk', { words: w }); if (a.go) { if (!VIEWS[a.go]?.[1](S.me.user)) return set({ answer: 'You do not have access to that screen.' }); close(); return A.go({ view: a.go }); } set(a); speak(a.answer ?? `${a.plan.title}. ${a.plan.lines.join('. ')}. Shall I do it?`); } catch (e) { say(e.message); } finally { wait(false); }
  };
  const pick = async (n, id) => { picks.current[n] = id; wait(true); try { set(await api('/talk', { words: r.said, picks: picks.current })); } catch (e) { say(e.message); } finally { wait(false); } };
  const mic = async () => { if (on) { stop.current?.(); return hear(false); } say(''); window.speechSynthesis?.cancel(); hear(true); let sent = false; try { stop.current = await listen({ heard: type, done: w => { hear(false); if (w && !sent) { sent = true; ask(w); } }, bad: m => { hear(false); say(m); } }); } catch { hear(false); say('The microphone did not start. Type instead.'); } };
  return <div className="speak"><div className="with"><label className="field"><span>Say it or type it</span><input id="say" value={text} onChange={e => type(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ask(text); } }} autoComplete="off" maxLength="300" placeholder="Add 24 cola" autoFocus /></label><button type="button" id="say-go" onClick={() => ask(text)} disabled={busy || !text.trim()}>Ask</button></div>
    {Listener && <button type="button" className={'mic' + (on ? ' live' : '')} aria-pressed={on} onClick={mic}><Icon name="mic" />{on ? 'Listening. Press to stop' : 'Press and speak'}</button>}{bad && <p className="bad" role="alert">{bad}</p>}
    <div aria-live="polite">{r?.answer && <p className="said">{r.guessed && 'I think you meant this. '}{r.answer}</p>}{r?.plan && <Plan key={JSON.stringify(r.plan.items)} plan={r.plan} pick={pick} yes={yes} no={() => set(null)} busy={busy} />}</div>
    {!r && <div className="notes tries">{TRY.map(t => <button type="button" key={t} onClick={() => { type(t); ask(t); }}>{t}</button>)}</div>}
    <p className="muted">{Listener ? 'Stokzo never gets the sound, only the words. Some browsers send the sound to their own maker to do this. ' : 'This browser cannot listen, so type instead. Chrome, Edge and Safari can. '}It understands English for now.</p>{'speechSynthesis' in window && <label className="check"><input type="checkbox" checked={loud} onChange={e => { louder(e.target.checked); memory.set('speak', e.target.checked); }} /><span>Read answers out loud on this device</span></label>}</div>;
}
