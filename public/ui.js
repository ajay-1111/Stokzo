// Shared by every screen: talking to the server, forms, tables, pictures and what is happening now.
import { bit, scene } from './art.js';

/* ---------- Helpers ---------- */
/** Find one element. */
export const $ = s => document.querySelector(s);
/** Make text safe to put in a page. */
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Pence as pounds, such as £4.50. */
export const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
/** Pence as a plain number for a form. */
export const pounds = p => (p / 100).toFixed(2);
/** A moment, in short. */
export const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Minutes as hours and minutes. */
export const hm = m => (m == null ? 'Working now' : `${Math.floor(m / 60)}h ${m % 60}m`);
/** Read an amount somebody typed, as whole pence. */
export function pence(v, name = 'Amount', signed = false) {
  const s = String(v ?? '').trim().replace(/^£/, '');
  if (!(signed ? /^-?\d{1,6}(\.\d{1,2})?$/ : /^\d{1,6}(\.\d{1,2})?$/).test(s)) throw new Error(`${name} should look like 12.99`);
  return Math.round(Number(s) * 100);
}
/** Small things this device remembers. Never a password or anybody's details. */
export const store = {
  /** Read something, or a stand-in. */
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  /** Remember something. False when the device has no room. */
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
/** A new id for a sale, made on this device so a repeat is recognised. */
export const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

/** Ask the server for something, or send it something. Says so clearly when there is no connection. */
export async function api(path, body) {
  let r;
  try { r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(body && path === '/card' ? 120000 : 12000) }); }
  catch { setOnline(false); throw Object.assign(new Error('No connection to the shop server'), { offline: true }); }
  setOnline(true);
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && path !== '/login' && S.me) { S.me = null; hooks.draw(); }
    throw Object.assign(new Error(j?.error ?? 'Something went wrong'), { code: j?.code, status: r.status });
  }
  return j;
}
let toastTimer;
/** A short message at the bottom of the screen. */
export function toast(t) { $('#toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('#toast').textContent = ''), 4500); }

/** The small picture for each pop-up, by its title. */
export const PIC = { 'Sell without a scan': 'scanner', 'The till needs an age check': 'id', 'Refuse sale': 'refuse', Cash: 'cash', 'Separate card machine': 'card', 'Did the card payment go through?': 'reader', 'Write this sale down': 'receipt', 'Manager approval': 'people', 'Start shift': 'cash', 'End shift': 'cash', 'The drawer matches': 'done', Find: 'find', 'Switch person': 'people', 'Parked sales': 'park', 'Open drawer without a sale': 'till', 'Recent sales': 'receipt', 'Sales waiting to send': 'receipt', 'Sales are waiting to send': 'receipt', 'Point at the barcode': 'scanner', 'Receipt printer': 'printer', 'Did the drawer open?': 'till', 'Print helper': 'printer', 'Start the print helper': 'printer', 'Drawer and receipts': 'till', 'Card machine': 'card', 'Which card machine?': 'card', 'Shop details': 'count', 'Ordering and emails': 'van', 'Sign everyone else out?': 'phone', 'Two-step sign-in': 'phone', 'Turn off two-step sign-in': 'phone', 'Add this to your authenticator app': 'phone', 'Save these recovery codes': 'shield', 'Check all records': 'shield', 'Nothing was altered': 'shield', 'Something was altered': 'warning', 'Search records': 'find', 'Add supplier': 'van', 'Book in delivery': 'van', 'Some costs went up': 'chart', 'Count or write off': 'count', 'Shelf is empty': 'empty', 'Record incident': 'warning', 'Prepare payslip': 'slip', 'Have you sent the wages?': 'cash', 'Correct a payslip': 'slip', 'Clock out': 'hours', 'What is wrong with these hours?': 'hours', 'Change password': 'shield', 'Add product': 'basket', 'Edit product': 'basket', 'Add person': 'people', 'Add category': 'basket' };
/** Show a form. `save` may throw: its message appears in the form and nothing typed is lost. */
export function ask({ title, pic = PIC[title], body = '', ok = 'Save', cancel = 'Cancel', save = async d => d, ready }) {
  const d = $('#dlg');
  return new Promise(done => {
    d.innerHTML = `<form><div class="head"><h1 id="dlg-title">${esc(title)}</h1>${pic ? bit(pic) : ''}</div>${body}<div class="err" role="alert"></div><div class="ends">${cancel ? `<button type="button" data-close>${esc(cancel)}</button>` : ''}${ok ? `<button class="go">${esc(ok)}</button>` : ''}</div></form>`;
    const f = d.querySelector('form'); let result = null, busy = false;
    const end = v => { result = v; d.close(); };
    f.onsubmit = async e => {
      e.preventDefault(); if (busy) return; busy = true; const b = f.querySelector('.go'); if (b) b.disabled = true;
      try { end((await save(Object.fromEntries(new FormData(f, e.submitter)), f)) ?? true); }
      catch (x) { f.querySelector('.err').textContent = x.message; } finally { busy = false; if (b) b.disabled = false; }
    };
    f.onclick = e => { if (e.target.closest('[data-close]')) end(null); const p = e.target.closest('[data-pick]'); if (p) end(p.dataset.pick); };
    d.oncancel = e => { if (busy || !cancel) e.preventDefault(); };
    d.onclose = () => done(result);
    d.showModal(); ready?.(f);
  });
}
/** One box in a form. */
export const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
/** A box for an amount in pounds. */
export const money = (label, name, value, attrs = '') => field(label + ' (£)', name, value == null ? '' : pounds(value), `inputmode="decimal" autocomplete="off" ${attrs}`);
/** A drop-down list. */
export const select = (label, name, opts, value) => `<label>${label}<select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
/** A tick box. */
export const check = (label, name, on) => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`;
/** A group where one is chosen. */
export const choices = (legend, name, opts) => `<fieldset class="choices"><legend>${legend}</legend>${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" required>${esc(t)}</label>`).join('')}</fieldset>`;
/** A group where several can be ticked. */
export const choices2 = (legend, opts) => `<fieldset class="choices"><legend>${legend}</legend>${opts.map(([k, t, on]) => `<label><input type="checkbox" name="p_${k}" ${on ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>`;
/** A friendly picture when a list is empty. */
export const nothing = (text, pic) => `<div class="none">${bit(pic)}<p>${text}</p></div>`;
/** A table, or a picture when it is empty. */
export const table = (heads, rows, none, pic) => rows.length ? `<div class="scroll"><table><thead><tr>${heads.map(h => `<th class="${h[0] === '#' ? 'num' : ''}">${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${heads[i][0] === '#' ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : pic ? nothing(none, pic) : `<p class="muted">${none}</p>`;
/** A button that runs an action. */
export const btn = (act, label, data = {}, cls = '') => `<button class="${cls}" data-act="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;

/** The top of a screen: what it is, one line about right now, the main buttons and a picture. */
export const top = (title, line, pic, actions = '') => `<section class="scene page"><div><h1>${title}</h1><p>${line}</p>${actions ? `<div class="notes">${actions}</div>` : ''}</div>${scene(pic)}</section>`;
/** A number with the right word after it. */
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** A bar showing how much is done. */
export const progress = (done, all) => `<div class="goal" role="img" aria-label="${done} of ${all} done"><i style="width:${all ? Math.round(done / all * 100) : 100}%"></i></div>`;

/* ---------- The Stokzo look ---------- */
export const NAME = 'stokzo'; // change the app's name here, and in index.html and app.webmanifest
/** How long the stock bar is: stock against what is needed until a week after the next delivery. */
export const level = (p, taken = 0) => { const full = Math.max(1, p.reorderAt + p.perDay * 7); return Math.max(0, Math.min(1, (p.stock - taken) / full)); };
export const ICON = {
  orders: '<path d="M4 5h2l2 10h9l2-7H7"/><circle cx="9" cy="19" r="1.500"/><circle cx="16" cy="19" r="1.500"/>', rota: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M8 14h3"/>', shops: '<path d="M4 9l2-5h12l2 5M4 9v11h16V9M4 9a3 3 0 0 0 5.300 1.500 3 3 0 0 0 5.400 0A3 3 0 0 0 20 9M10 20v-5h4v5"/>', privacy: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"/>',
  home: '<path d="M4 11l8-7 8 7v9H4zM10 20v-5h4v5"/>', truck: '<path d="M2 6h11v10H2zM13 10h4l4 3v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>', count: '<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',
  till: '<rect x="3" y="10" width="18" height="10" rx="2"/><path d="M6 10V4h9v6M9 15h6"/>', stock: '<path d="M10 2h4v5c0 2 3 3 3 6v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-7c0-3 3-4 3-6zM7 15h10"/>', dashboard: '<path d="M5 3h14l-2 16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zM6 11h12"/>',
  reports: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>', setup: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', fix: '<path d="M4 6v12M8 6v12M11 6v5M15 6v4M19 6v3M12 20l1-4 6-6 3 3-6 6z"/>',
  team: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-5 3-7 7-7s7 2 7 7M16 4a4 4 0 0 1 0 8M19 14c2 1 3 3 3 7"/>', mine: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>', log: '<path d="M6 3h9l4 4v14H6zM10 12h5M10 16h5"/>', more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
/** A thin line icon. */
export const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
/** Light or dark. */
export const night = v => { document.documentElement.dataset.theme = v ? 'dark' : 'light'; };
/** Which colour set this device uses. */
export const accent = v => { document.documentElement.dataset.accent = v; };
night(store.get('night', false)); accent(store.get('look', 'ember').replace('mint', 'ember'));
/** Whether things may move. */
export const motion = v => { document.documentElement.dataset.motion = v ? 'on' : 'off'; };
motion(store.get('motion', true)); // white unless this device chooses otherwise
export const still = matchMedia('(prefers-reduced-motion:reduce)'), calm = { get matches() { return still.matches || document.documentElement.dataset.motion === 'off'; } };

/* ---------- State ---------- */
export const S = { me: null, products: [], view: 'till', online: true, find: '', data: null, basket: store.get('basket', []), parked: store.get('parked', []), queue: store.get('queue', []), age: null, attempt: null, saleId: null, busy: false };
/** One product. */
export const byId = id => S.products.find(p => p.id === Number(id));
/** One category. */
export const cat = id => S.me.categories.find(c => c.id === Number(id));
/** Today at the shop. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: S.me.shop.timezone }).format(new Date());
/** A date some days before today. */
export const daysAgo = n => new Date(Date.parse(today()) - n * 864e5).toISOString().slice(0, 10);
/** Remember whether the server can be reached, and send waiting sales when it comes back. */
export function setOnline(v) { if (S.online !== v) { S.online = v; hooks.netBar(); if (v) hooks.sync(); } }
/** Things the shared code asks the app to do. app.js fills these in. */
export const hooks = { draw() {}, netBar() {}, sync() {} };
/** How senior somebody is on this device. A PIN sign-in always counts as an employee. */
export const rank = u => (u.auth === 'pin' ? 1 : { staff: 1, manager: 2, owner: 3 }[u.role]);
/** Drop-down of every product. */
export const productPick = (label = 'Product') => select(label, 'productId', [['', 'Choose'], ...S.products.map(p => [p.id, p.name])]);
/** Stop unless something was chosen. */
export const need = (v, m) => { if (!v) throw new Error(m); return Number(v); };
/** A moment in the form a date and time box wants. */
export const localTime = t => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
/** Hand somebody a small text file. */
export function download(name, text, type = 'text/plain') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
/** The box that asks for the person's own password again. */
export const passwordBox = () => field('Your password', 'password', '', 'type="password" autocomplete="current-password" required');
/** The boxes for a manager to approve something with their PIN. */
export const approverBoxes = label => `${select(label, 'userId', S.me.team.filter(t => t.role !== 'staff').map(t => [t.id, t.name]))}${field('Their PIN', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off" required')}`;
