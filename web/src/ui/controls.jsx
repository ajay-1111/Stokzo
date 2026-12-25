// The only buttons, boxes and tables in the app. Every one takes its size from the same few values at the top of style.css, so they line up on any screen.
import { useEffect, useRef } from 'react';
import { Bit, Scene, Goods } from './Art.jsx';
import { run } from '../lib/actions.js';
import { gbp, pounds } from '../lib/format.js';
import { S } from '../lib/store.js';
import { calm } from '../lib/look.js';

/** A button that runs an action by name. Anything else given is passed to the action. */
export const Act = ({ act, look = '', children, disabled, label, current, pressed, ...data }) => <button type="button" className={look} disabled={disabled} aria-label={label} aria-current={current} aria-pressed={pressed} data-act={act} {...Object.fromEntries(Object.entries(data).map(([k, v]) => ['data-' + k, v]))} onClick={() => run(act, data)}>{children}</button>;
/** One box in a form. */
export const Field = ({ label, name, value = '', ...more }) => <label className="field"><span>{label}</span><input name={name} defaultValue={value ?? ''} {...more} /></label>;
/** A box for an amount in pounds. */
export const Money = ({ label, name, value, ...more }) => <Field label={label + ' (£)'} name={name} value={value == null ? '' : pounds(value)} inputMode="decimal" autoComplete="off" {...more} />;
/** A box for more than one line. */
export const Area = ({ label, name, value = '', rows = 3, ...more }) => <label className="field"><span>{label}</span><textarea name={name} rows={rows} defaultValue={value} {...more} /></label>;
/** A drop-down list. */
export const Select = ({ label, name, options, value, ...more }) => <label className="field"><span>{label}</span><select name={name} defaultValue={value ?? options[0]?.[0]} {...more}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
/** A tick box. */
export const Check = ({ children, name, on = false }) => <label className="check"><input type="checkbox" name={name} defaultChecked={!!on} /><span>{children}</span></label>;
/** A group where one is chosen. */
export const Choices = ({ legend, name, options, value, onChange }) => <fieldset className="choices"><legend>{legend}</legend>{options.map(([v, t]) => <label key={v}><input type="radio" name={name} value={v} defaultChecked={value != null && String(v) === String(value)} onChange={onChange && (() => onChange(v))} required />{t}</label>)}</fieldset>;
/** A group where several can be ticked. Each option is [name, words, ticked]. */
export const Ticks = ({ legend, options, tall }) => <fieldset className={'choices' + (tall ? ' tall' : '')}><legend>{legend}</legend>{options.map(([k, t, on, hidden]) => <label key={k} hidden={hidden}><input type="checkbox" name={k} defaultChecked={!!on} />{t}</label>)}</fieldset>;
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
/** A table, or a picture when it is empty. A heading that starts with # holds numbers. */
export function Table({ heads, rows, none, pic }) {
  if (!rows.length) return pic ? <Nothing pic={pic}>{none}</Nothing> : <p className="muted">{none}</p>;
  const num = i => (heads[i][0] === '#' ? 'num' : '');
  return <div className="scroll"><table><thead><tr>{heads.map((h, i) => <th key={i} className={num(i)}>{h.replace('#', '')}</th>)}</tr></thead><tbody>{rows.map((r, k) => <tr key={k}>{r.map((c, i) => <td key={i} className={num(i)}>{c}</td>)}</tr>)}</tbody></table></div>;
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
/** Drop-down of every product. */
export const ProductPick = ({ label = 'Product', name = 'productId' }) => <Select label={label} name={name} options={[['', 'Choose'], ...S.products.map(p => [p.id, p.name])]} />;
/** The box that asks for the person's own password again. */
export const PasswordBox = ({ label = 'Your password', name = 'password' }) => <Field label={label} name={name} type="password" autoComplete="current-password" required />;
/** A box for a PIN. */
export const PinBox = ({ label, name = 'pin', required = true }) => <Field label={label} name={name} type="password" inputMode="numeric" autoComplete="off" required={required} />;
/** The boxes for a manager to approve something with their PIN. */
export const Approver = ({ label }) => <><Select label={label} name="userId" options={S.me.team.filter(t => t.role !== 'staff').map(t => [t.id, t.name])} /><PinBox label="Their PIN" /></>;
