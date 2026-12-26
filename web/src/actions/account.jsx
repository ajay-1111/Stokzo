// Getting around, and everything about your own account: sign-in, devices, two-step codes, and the records only an owner can check.
import { flushSync } from 'react-dom';
import { useState } from 'react';
import LANGUAGES from '../../../shared/languages/names.json';
import { A } from '../lib/actions.js';
import { api, load, refreshProducts, reloadMe } from '../lib/api.js';
import { S, byId, changed, daysAgo, memory, refresh, toast, today } from '../lib/store.js';
import { leaving } from '../lib/moves.js';
import { installed, thisKind } from '../lib/install.js';
import { InstallGuide } from '../ui/Install.jsx';
import { calm, setLook } from '../lib/look.js';
import { gbp, plain, when } from '../lib/format.js';
import { add, canChange } from '../lib/basket.js';
import { find as findIn } from '../../../shared/search.js';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Check, Field, PasswordBox, PinBox, Row, Select, Table } from '../ui/controls.jsx';
import { VIEWS, firstView, menu } from '../screens/views.js';

const COLOURS = [['ember', '#560a2b,#9c1433 40%,#cf3f1b 75%,#ffbf47', 'Ember'], ['orchid', '#6a1bd1,#f06bb5', 'Orchid'], ['graphite', '#111827,#8a97ab', 'Graphite']];
/** Pick the colours for this device. */
function Colours() {
  const [now, set] = useState(document.documentElement.dataset.accent);
  return <div className="accents"><span>Colour</span>{COLOURS.map(([k, c, t]) => <button type="button" key={k} data-accent={k} aria-label={t} aria-pressed={now === k} style={{ '--c': `linear-gradient(135deg,${c})` }} onClick={() => { setLook('accent', k); set(k); }} />)}</div>;
}
/** Type to find a product or a screen. */
function Finder() {
  const [q, set] = useState(''), { items: all, guessed } = (r => ({ ...r, items: r.items.slice(0, 7) }))(findIn(q, [...Object.entries(VIEWS).filter(([, v]) => v[1](S.me.user)).map(([k, v]) => [`v:${k}`, v[0], 'Open']), ...S.products.map(p => [`p:${p.id}`, p.name, `${gbp(p.price)}, ${p.stock} left`])], { read: x => x[1] }));
  return <><input name="q" value={q} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.target.form.querySelector('.finds button')?.click(); } }} aria-label="Find a product or screen" placeholder="Product or screen" autoComplete="off" autoFocus />{guessed && <p className="guess">Did you mean:</p>}<div className="stack finds">{all.map(([id, t, side]) => <Pick key={id} value={id}><span>{t}</span><small>{side}</small></Pick>)}{!all.length && <p>Nothing matches.</p>}</div></>;
}

Object.assign(A, {
  /** Open a screen. */
  go: d => { leaving(); const move = () => { [S.view, S.tab] = d.view.split('/'); flushSync(changed); scrollTo(0, 0); }; if (document.startViewTransition && !calm()) document.startViewTransition(move); else move(); },
  /** Undo what the message at the bottom is about. */
  undoNow: async () => { const u = S.undo; S.undo = null; S.toast = ''; changed(); if (typeof u === 'function') return u(); const r = await api(`/undo/${u}`, {}); toast(`Undone: ${r.label}`); await reloadMe(); await refreshProducts(); refresh(); },
  /** Everything that can still be undone. */
  undoList: async () => {
    const list = await api('/undo'), r = await ask({ title: 'Undo a change', pic: 'count', ok: null, cancel: 'Close', body: <><p>Undoing adds a matching entry the other way, so the records still show both. To undo a sale, open Recent sales on the till and refund it.</p>{list.length ? <Table heads={['What', 'When', '']} rows={list.map(u => [<>{u.label}{!u.mine && <><br /><span className="muted">{u.name}</span></>}</>, when(u.at), <Pick value={String(u.id)}>Undo</Pick>])} /> : <p className="muted">Nothing to undo from the last day.</p>}</> });
    if (r) { S.undo = Number(r); await A.undoNow(); }
  },
  /** Try the current screen again. */
  reload: refresh,
  /** The screens that do not fit along the bottom of a phone. */
  more_views: async () => { const v = await ask({ title: 'More', ok: null, cancel: 'Close', body: <div className="stack">{menu().flatMap(g => g[1]).slice(4).map(k => <Pick key={k} value={k}>{VIEWS[k][0]}</Pick>)}</div> }); if (v) A.go({ view: v }); },
  /** The menu behind your name. */
  person_menu: async () => {
    const dark = document.documentElement.dataset.theme === 'dark', still = document.documentElement.dataset.motion === 'off';
    const v = await ask({ title: S.me.user.name, ok: null, cancel: 'Close', body: <><div className="stack"><Pick value="switch">Switch person</Pick>{S.me.shops.length > 1 && <Pick value="shopPick">Switch shop</Pick>}<Pick value="customer">Customer screen</Pick><Pick value="alerts">Alerts on this device</Pick>{!installed() && <Pick value="installApp">Install as an app</Pick>}<Pick value="language">Language</Pick><Pick value="night">{dark ? 'Light mode' : 'Dark mode'}</Pick><Pick value="motion">{still ? 'Turn on motion' : 'Turn off motion'}</Pick><Pick value="logout">Sign out</Pick></div><Colours /></> });
    if (v === 'night') setLook('theme', !dark); else if (v === 'motion') setLook('motion', still); else if (v) await A[v]({});
  },
  /** Show how to put it on this device. */
  installApp: () => ask({ title: 'Install as an app', pic: 'phone', wide: true, ok: null, cancel: 'Close', body: <InstallGuide kind={thisKind()} /> }),
  /** Choose the words this person sees. */
  language: async () => { const v = await ask({ title: 'Language', pic: 'people', ok: null, cancel: 'Close', body: <><div className="stack">{Object.entries(LANGUAGES).map(([k, n]) => <Pick key={k} value={k}><span lang={k}>{n}</span></Pick>)}</div><p className="muted">This changes the words on the till and in daily jobs, for you only. Anything not translated yet stays in English.</p></> }); if (!v) return; await api('/language', { lang: v }); memory.set('lang', v); await reloadMe(); },
  /** Find a product or a screen. */
  find: async () => { const v = await ask({ title: 'Find', ok: null, cancel: 'Close', body: <Finder /> }); if (!v) return; const [kind, id] = v.split(':'); if (kind === 'v') A.go({ view: id }); else { S.view = 'till'; add(byId(id)); changed(); } },
  /** Sign out of this device. */
  logout: async () => { if (S.queue.length && !(await ask({ title: 'Sales are waiting to send', ok: 'Sign out anyway', body: <p>They stay safely on this till and send after the next sign-in.</p> }))) return; await api('/logout', {}).catch(() => {}); Object.assign(S, { me: null, basket: [], age: null, approver: null, lastSales: null }); memory.set('basket', []); memory.drop('cache'); history.replaceState(null, '', location.pathname); changed(); },
  /** Somebody else takes over this till with their PIN. */
  switch: () => { if (!canChange()) return; return ask({ title: 'Switch person', ok: 'Switch', body: <><Select label="Who is taking over?" name="userId" options={S.me.team.map(t => [t.id, t.name])} /><PinBox label="Their PIN" /></>, save: async d => { await api('/switch', { userId: Number(d.userId), pin: d.pin }); await load(); S.view = VIEWS.till[1]() ? 'till' : firstView(); S.lastSales = null; changed(); } }); },
  /** Start a new business, on servers that allow it. */
  signUp: () => ask({ title: 'Start a new shop', pic: 'basket', ok: 'Email me a link', body: <><Field label="Shop name" name="shop" required maxLength="80" /><Field label="Your name" name="name" autoComplete="name" required maxLength="80" /><Field label="Your email" name="email" type="email" autoComplete="email" required /><Check name="agree">I have read and accept the <a href="#legal=terms" target="_blank">terms</a>, the <a href="#legal=data-agreement" target="_blank">data agreement</a> and the <a href="#privacy" target="_blank">privacy notice</a></Check></>, save: async f => { await api('/signup', { ...f, agree: !!f.agree }); toast('Check your email to choose a password'); } }),
  /** Ask for a link to choose a new password. */
  forgot: d => ask({ title: 'Reset your password', pic: 'phone', ok: 'Email me a link', body: <><p>If that address has an account, a link arrives in a minute or two. It works once.</p><Field label="Your email" name="email" value={d.email} type="email" autoComplete="username" required /></>, save: async f => { await api('/reset', f); toast('If there is an account, the email is on its way'); } }),
  /** Clock in or out. */
  clock: async () => { const out = S.me.clockedIn, r = out ? await ask({ title: 'Clock out', ok: 'Clock out', body: <Field label="Unpaid break, minutes" name="breakMinutes" value={0} type="number" min="0" required />, save: d => api('/clock', { breakMinutes: Number(d.breakMinutes) }) }) : await api('/clock', {}); if (r) { S.me.clockedIn = !out; toast(out ? 'Clocked out' : 'Clocked in'); refresh(); } },
  /** Question your own hours. */
  query: d => ask({ title: 'What is wrong with these hours?', ok: 'Send', body: <Field label="Message to the owner" name="query" required maxLength="200" />, save: async f => { await api('/my/hours/query', { id: Number(d.id), query: f.query }); toast('Sent to the owner'); refresh(); } }),
  /** Change your own password. */
  password: () => ask({ title: 'Change password', body: <><PasswordBox label="Current password" name="current" /><Field label={`New password, ${S.me.rules.passwordMin}+ characters`} name="next" type="password" autoComplete="new-password" required /></>, save: async d => { await api('/password', d); S.me = null; toast('Password changed. Sign in again.'); } }),
  /** Change your till PIN. */
  pinChange: () => ask({ title: 'Change till PIN', pic: 'shield', body: <><PasswordBox name="current" /><PinBox label="New PIN" /></>, save: async f => { await api('/pin', f); toast('PIN changed'); } }),
  /** Where you are signed in, with a way to end any of them. */
  devices: async () => { const list = await api('/my/devices'), r = await ask({ title: 'Where I am signed in', pic: 'phone', ok: null, cancel: 'Close', body: <><div className="stack">{list.map(x => <Pick key={x.id} value={x.id} disabled={x.here}><span>{x.device ?? 'A device'}</span><small>{x.here ? 'This device' : `Used ${when(x.seen_at)}. Press to sign out`}</small></Pick>)}</div>{list.length > 1 && <Pick value="all" look="stop">Sign out every other device</Pick>}</> }); if (!r) return; const n = await api('/my/devices/end', r === 'all' ? {} : { id: r }); toast(`${n.count} signed out`); },
  /** Turn two-step sign-in on or off. */
  twoStep: async () => {
    let kept; const a = await ask({ title: 'Two-step sign-in', ok: 'Turn on', body: <><p>After your password, you also enter a code from an authenticator app on your phone. A stolen password is then not enough.</p><PasswordBox /><Pick value="off">It is on and I want to turn it off</Pick></>, save: async d => { kept = d.password; return api('/two-step', { step: 'start', password: kept }); } });
    if (!a) return;
    if (a === 'off') return ask({ title: 'Turn off two-step sign-in', ok: 'Turn off', body: <><PasswordBox /><Field label="Code from the app" name="code" inputMode="numeric" required /></>, save: async d => { await api('/two-step', { step: 'off', ...d }); toast('Two-step sign-in is off'); refresh(); } });
    const done = await ask({ title: 'Add this to your authenticator app', ok: 'Confirm', body: <><p>On your phone, <a href={a.link}>open the authenticator app</a>. On a computer, choose "enter a setup key" in the app and type this:</p><p className="key">{a.secret.match(/.{4}/g).join(' ')}</p><Field label="The 6-digit code it shows" name="code" inputMode="numeric" autoComplete="one-time-code" required /></>, save: d => api('/two-step', { step: 'confirm', password: kept, code: d.code }) });
    if (done) { await ask({ title: 'Save these recovery codes', ok: 'I have saved them', cancel: null, body: <><p>Each one works once if you lose your phone. They are not shown again.</p><p className="key">{done.codes.map(c => <span key={c}>{c}<br /></span>)}</p></> }); await load(); refresh(); }
  },
  /** Recent sign-ins and blocked attempts. */
  securityLog: async () => { const l = await api('/security'); await ask({ title: 'Sign-ins and blocked attempts', pic: 'shield', wide: true, ok: null, cancel: 'Close', body: <Table heads={['When', 'Who', 'What', 'From']} rows={l.map(x => [when(x.at), x.name ?? 'Unknown', <>{plain(x.event)}{x.detail && <><br /><span className="detail">{x.detail}</span></>}</>, <>{x.device}<br /><span className="detail">{x.ip}</span></>])} none="Nothing yet." pic="shield" /> }); },
  /** End every session in the business except this one. */
  everyoneOut: async () => { if (await ask({ title: 'Sign everyone else out?', ok: 'Sign them out', body: <p>Use this if a phone or tablet is lost. Everyone, including the tills, must sign in again. Unsent offline sales stay on their till.</p> })) { const r = await api('/sign-out-everyone', {}); toast(`${r.count} signed out`); } },
  /** Check that nothing was altered behind the app's back. */
  checkRecords: async () => {
    const r = await ask({ title: 'Check all records', ok: 'Check now', body: <Field label="Seal from an old daily email (optional)" name="seal" />, save: d => api('/records/check', d) }); if (!r) return; const bad = !r.ok || r.sealOk === false;
    await ask({ title: bad ? 'Something was altered' : 'Nothing was altered', ok: 'Close', cancel: null, body: <><p>Checked {r.checked} records and {r.sales} sales.</p>{r.sealOk === false ? <p className="bad">That seal does not match. Records may have been removed since that email, or the seal was mistyped.</p> : r.sealOk && <p>Your old seal matches.</p>}{r.problems.map(p => <p className="bad" key={p}>{p}</p>)}<p>Today’s seal, to keep somewhere safe:</p><p className="key">{r.seal}</p></> });
  },
  /** Search the permanent record. */
  searchRecords: async () => {
    let q = { from: daysAgo(7), to: today(), action: '', userId: '' };
    for (;;) {
      const r = await api('/audit?' + new URLSearchParams(q)), next = await ask({ title: 'Search records', wide: true, ok: 'Search', cancel: 'Close', body: <><Row><Field label="From" name="from" value={q.from} type="date" required /><Field label="To" name="to" value={q.to} type="date" required /></Row><Row><Select label="What" name="action" options={[['', 'Everything'], ...r.actions.map(a => [a, plain(a)])]} value={q.action} /><Select label="Who" name="userId" options={[['', 'Anyone'], ...S.me.team.map(t => [t.id, t.name])]} value={q.userId} /></Row><a href={`/api/audit?${new URLSearchParams({ ...q, format: 'csv' })}`} download>Download these records (CSV)</a><Table heads={['When', 'Who', 'What', 'Detail']} rows={r.rows.map(x => [when(x.at), x.name ?? 'Not signed in', plain(x.action), <span className="detail">{x.detail}</span>])} none="Nothing matches." /></> });
      if (!next) return; q = next;
    }
  },
});
