// The only buttons, boxes and tables in the app. Every one takes its size from the same few values at the top of style.css, so they line up on any screen.
import { useEffect, useId, useRef, useState } from 'react';
import { correct, dictionary, find as findIn } from '../../../shared/search.js';
import WORDS from '../../../shared/words.json';
import { barcodeForms, normaliseScan } from '../../../shared/rules.js';
import { Pick } from './Dialog.jsx';
import { Bit, Scene, Goods } from './Art.jsx';
import { run } from '../lib/actions.js';
import { gbp, pounds } from '../lib/format.js';
import { S, amountOf, changed, memory, refresh } from '../lib/store.js';
import { calm } from '../lib/look.js';

/** A button that runs an action by name. Anything else given is passed to the action. */
export const Act = ({ act, look = '', children, disabled, label, current, pressed, ...data }) => <button type="button" className={look} disabled={disabled} aria-label={label} aria-current={current} aria-pressed={pressed} data-act={act} {...Object.fromEntries(Object.entries(data).map(([k, v]) => ['data-' + k, v]))} onClick={() => run(act, data)}>{children}</button>;
/** One box in a form. */
export const Field = ({ label, name, value = '', ...more }) => <label className="field"><span>{label}</span><input name={name} defaultValue={value ?? ''} {...more} /></label>;
/** A box for an amount in pounds. */
export const Money = ({ label, name, value, ...more }) => <Field label={label + ' (£)'} name={name} value={value == null ? '' : pounds(value)} inputMode="decimal" autoComplete="off" {...more} />;
/** A box for more than one line. */
export const Area = ({ label, name, value = '', rows = 3, ...more }) => <label className="field"><span>{label}</span><textarea spellCheck lang="en-GB" name={name} rows={rows} defaultValue={value} {...more} /></label>;
/** A drop-down list. */
export const Select = ({ label, name, options, value, ...more }) => <label className="field"><span>{label}</span><select name={name} defaultValue={value ?? options[0]?.[0]} {...more}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
/** A tick box. */
export const Check = ({ children, name, on = false }) => <label className="check"><input type="checkbox" name={name} defaultChecked={!!on} /><span>{children}</span></label>;
/** A group where one is chosen. */
export const Choices = ({ legend, name, options, value, onChange }) => <fieldset className="choices"><legend>{legend}</legend>{options.map(([v, t]) => <label key={v}><input type="radio" name={name} value={v} defaultChecked={value != null && String(v) === String(value)} onChange={onChange && (() => onChange(v))} required />{t}</label>)}</fieldset>;
/** A group where several can be ticked. Each option is [name, words, ticked]. */
export const Ticks = ({ legend, options, tall }) => <fieldset className={'choices' + (tall ? ' tall' : '')}><legend>{legend}</legend>{options.map(([k, t, on, hidden]) => <label key={k} hidden={hidden}><input type="checkbox" name={k} defaultChecked={!!on} />{t}</label>)}</fieldset>;
/** The parts of a screen, as a row of buttons. */
export const TabBar = ({ parts, at }) => <div className="tabs" role="group" aria-label="What to show">{parts.map(([k, t]) => <button type="button" key={k} data-tab={k} aria-pressed={k === at} onClick={() => { S.tab = k; changed(); }}>{t}</button>)}</div>;
/** Two dates with a Show button. `keep` is where they are remembered. More buttons can follow. */
export const Dates = ({ keep, from, to, children }) => <form className="bar" onSubmit={e => { e.preventDefault(); S[keep] = Object.fromEntries(new FormData(e.target)); refresh(); }}><Row><Field label="From" name="from" type="date" value={from} required /><Field label="To" name="to" type="date" value={to} required /></Row><button>Show</button>{children}</form>;
/** Boxes side by side. Their boxes stay level even when one label is longer. */
export const Row = ({ children }) => <div className="row">{children}</div>;
/** Buttons in a line, which wrap together on a small screen. */
export const Buttons = ({ children }) => <div className="notes">{children}</div>;
/** A block of the page. */
export const Panel = ({ title, pic, tint, look = '', children }) => <section className={'panel ' + (pic ? 'pictured ' : '') + (tint ? 'tint ' : '') + look}>{pic && <Bit name={pic} />}{title && <h2>{title}</h2>}{children}</section>;
/** The top of a screen: what it is, one line about right now, the main buttons and a picture. */
export const Top = ({ title, line, pic, children, extra }) => <section className="scene page"><div><h1>{title}</h1><p>{line}</p>{extra}{children && <Buttons>{children}</Buttons>}</div><Scene name={pic} /></section>;
/** A friendly picture when a list is empty. */
export const Nothing = ({ pic, children }) => <div className="none"><Bit name={pic} /><p>{children}</p></div>;
/** How many rows a page of any list holds. */
export const PAGE = 25;
/** Bring the top of a list back into view after its page is turned, clear of the bar at the top. */
export const showTop = el => requestAnimationFrame(() => { if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' }); });
/** Back, Next and where you are in a long list. Nothing shows when everything fits on one page. `more` means the server has older ones. */
export function Pager({ at, size, all, go, more }) {
  const pages = Math.ceil(all / size), [busy, set] = useState(false), turn = async n => { set(true); try { await go(n); } finally { set(false); } };
  return pages < 2 && !more ? null : <nav className="pager" aria-label="Pages"><button type="button" data-page="back" disabled={!at || busy} onClick={() => turn(at - 1)}>Back</button><span aria-live="polite">{at * size + 1} to {Math.min(all, (at + 1) * size)} of {all}{more ? ' or more' : ''}</span><button type="button" data-page="next" disabled={(at + 1 >= pages && !more) || busy} onClick={() => turn(at + 1)}>Next</button></nav>;
}
/** A table, or a picture when it is empty. A heading that starts with # holds numbers. */
export function Table({ heads, rows, none, pic, whole }) {
  const [page, go] = useState(0), last = Math.max(0, Math.ceil(rows.length / PAGE) - 1), at = Math.min(page, last), top = useRef(null), shown = whole ? rows : rows.slice(at * PAGE, at * PAGE + PAGE);
  if (!rows.length) return pic ? <Nothing pic={pic}>{none}</Nothing> : <p className="muted">{none}</p>;
  const num = i => (heads[i][0] === '#' ? 'num' : '');
  return <><div className="scroll" ref={top} tabIndex={-1}><table><thead><tr>{heads.map((h, i) => <th key={i} className={num(i)}>{h.replace('#', '')}</th>)}</tr></thead><tbody>{shown.map((r, k) => <tr key={at * PAGE + k}>{r.map((c, i) => <td key={i} className={num(i)}>{c}</td>)}</tr>)}</tbody></table></div>{!whole && <Pager at={at} size={PAGE} all={rows.length} go={n => { go(n); showTop(top.current); }} />}</>;
}
/** A bar showing how much is done. */
export const Progress = ({ done, all }) => <div className="goal" role="img" aria-label={`${done} of ${all} done`}><i style={{ width: `${all ? Math.round(done / all * 100) : 100}%` }} /></div>;
/** How full a shelf is, as a thin line. */
export const Tube = ({ full, low }) => <i className={'tube' + (low ? ' low' : '')} style={{ '--f': `${Math.round(full * 100)}%` }} />;
/** A product's name with its picture. */
export const Named = ({ p, children }) => <span className="named"><Goods p={p} /><span>{children ?? p.name}</span></span>;
/** The same, when only the name is known. */
export const NamedBy = ({ name }) => <Named p={S.products.find(p => p.name === name) ?? { name, id: 0, category: '' }} />;
/** A figure that rolls to its new value. The final number is always exact. */
export function Roll({ value, from }) {
  const at = useRef(null), was = useRef(from ?? value);
  useEffect(() => {
    const start = was.current, el = at.current; was.current = value; if (start === value || calm()) { el.textContent = gbp(value); return; }
    let id; const t0 = performance.now(), step = t => { const k = Math.max(0, Math.min(1, (t - t0) / 260)); el.textContent = gbp(Math.round(start + (value - start) * k)); if (k < 1) id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step); return () => { cancelAnimationFrame(id); el.textContent = gbp(value); };
  }, [value]);
  return <span ref={at}>{gbp(was.current)}</span>;
}
/** Words the shop uses, for correcting spelling. Made again only when the products change. */
let known = null, knownFrom = null;
/** The shop's own names, then common shop words, then anything this till was told to leave alone. */
function dictionaryNow() { if (knownFrom !== S.products) { known = dictionary([...S.products.map(p => p.name), ...S.me.categories.map(c => c.name), ...S.me.suppliers.map(s => s.name), ...memory.get('words', [])], WORDS); knownFrom = S.products; } return known; }
/** Correct the spelling of a name somebody typed. */
export const tidyName = text => correct(text, dictionaryNow());
/** Never correct these words again on this till. */
export function keepWords(changes) { memory.set('words', [...new Set([...memory.get('words', []), ...changes.map(c => c[0])])].slice(-500)); knownFrom = null; }
/** A box for a name, which corrects spelling when you leave it and always lets you keep what you typed. With `already`, it also shows products that are on the system. */
export function NameBox({ label, name, value = '', already, ...more }) {
  const box = useRef(null), [said, say] = useState(null), [text, set] = useState(value ?? ''), like = already && text.trim().length > 2 ? findIn(text, S.products).items.slice(0, 3) : [];
  /** Correct it now. True when something changed. */
  const fix = () => { const r = tidyName(box.current.value), was = box.current.value; if (!r.changes.length) return false; box.current.value = r.text; set(r.text); setTimeout(() => box.current && say({ ...r, was }), 250); return true; }; // the note waits, so a button being pressed does not move
  const keep = () => { keepWords(said.changes); box.current.value = said.was; set(said.was); say(null); box.current.focus(); };
  return <div className="namebox"><label className="field"><span>{label}</span><input ref={box} name={name} defaultValue={value ?? ''} maxLength="80" spellCheck lang="en-GB" autoComplete="off" onChange={e => { set(e.target.value); say(null); }} onBlur={fix} onKeyDown={e => { if (e.key === 'Enter' && fix()) e.preventDefault(); }} {...more} /></label>
    {said && <p className="fixed" role="status">Spelling corrected: {said.changes.map(c => `${c[0]} to ${c[1]}`).join(', ')}. <button type="button" className="plain" data-keep="" onClick={keep}>Keep what I typed</button></p>}
    {like.length > 0 && <div className="like"><small>Already on the system. Tap to use it:</small>{like.map(p => <Pick key={p.id} value={`p:${p.id}`}>{p.name}, {gbp(p.price)}</Pick>)}</div>}</div>;
}
/** Type a few letters, or scan, to choose a product. Wrong spelling still finds it. */
export function ProductPick({ label = 'Product', name = 'productId' }) {
  const [q, type] = useState(''), [got, take] = useState(null), [at, move] = useState(0), box = useRef(null), id = useId(), { items, guessed } = q.trim() && !got ? findIn(q, S.products, { read: p => `${p.name} ${p.category}`, codes: p => p.codes }) : { items: [] }, list = items.slice(0, 8);
  const choose = p => { take(p); type(p.name); }, key = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move((at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % (list.length || 1)); }
    else if (e.key === 'Enter' && !got && q.trim()) { e.preventDefault(); const code = barcodeForms(normaliseScan(q)), exact = S.products.find(p => p.codes.some(c => code.includes(c))); if (exact ?? list[at]) choose(exact ?? list[at]); }
  };
  return <div className="picker"><label className="field"><span>{label}</span><input ref={box} role="combobox" aria-expanded={list.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={list[at] ? `${id}${list[at].id}` : undefined} data-pickfor={name} value={q} autoComplete="off" placeholder="Type a name, or scan" onChange={e => { type(e.target.value); take(null); move(0); }} onKeyDown={key} /></label><input type="hidden" name={name} value={got?.id ?? ''} />
    {q.trim() && !got && <div className="options" id={id} role="listbox">{guessed && <small>Did you mean:</small>}{list.map((p, i) => <button type="button" key={p.id} id={`${id}${p.id}`} role="option" aria-selected={i === at} data-choose={p.id} onClick={() => choose(p)}><Goods p={p} /><span>{p.name}</span><small>{amountOf(p, p.stock)} in stock</small></button>)}{!list.length && <small>Nothing like that is on the system.</small>}</div>}{got && <p className="chosen"><Goods p={got} /> {amountOf(got, got.stock)} in stock at {gbp(got.price)}{got.soldBy === 'weight' && ' a kilogram. Enter kilograms below'}</p>}</div>;
}
/** The box that asks for the person's own password again. */
export const PasswordBox = ({ label = 'Your password', name = 'password' }) => <Field label={label} name={name} type="password" autoComplete="current-password" required />;
/** A box for a PIN. */
export const PinBox = ({ label, name = 'pin', required = true }) => <Field label={label} name={name} type="password" inputMode="numeric" autoComplete="off" required={required} />;
/** The boxes for a manager to approve something with their PIN. */
export const Approver = ({ label }) => <><Select label={label} name="userId" options={S.me.team.filter(t => t.role !== 'staff').map(t => [t.id, t.name])} /><PinBox label="Their PIN" /></>;
