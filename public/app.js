import { lineTotal, oldEnough, withinHours, validBarcode, normaliseScan, barcodeForms, REASONS } from './rules.js';
import { streetArt, storeArt, ownerArt, counterArt, teamArt, moment, trouble, bit, scene, goodsArt } from './art.js';

/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
const pounds = p => (p / 100).toFixed(2);
const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hm = m => (m == null ? 'Working now' : `${Math.floor(m / 60)}h ${m % 60}m`);
function pence(v, name = 'Amount', signed = false) {
  const s = String(v ?? '').trim().replace(/^£/, '');
  if (!(signed ? /^-?\d{1,6}(\.\d{1,2})?$/ : /^\d{1,6}(\.\d{1,2})?$/).test(s)) throw new Error(`${name} should look like 12.99`);
  return Math.round(Number(s) * 100);
}
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

async function api(path, body) {
  let r;
  try { r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(body && path === '/card' ? 120000 : 12000) }); }
  catch { setOnline(false); throw Object.assign(new Error('No connection to the shop server'), { offline: true }); }
  setOnline(true);
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && path !== '/login' && S.me) { S.me = null; draw(); }
    throw Object.assign(new Error(j?.error ?? 'Something went wrong'), { code: j?.code, status: r.status });
  }
  return j;
}
let toastTimer;
function toast(t) { $('#toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('#toast').textContent = ''), 4500); }

/** Show a form. `save` may throw: its message appears in the form and nothing typed is lost. */
const PIC = { 'Sell without a scan': 'scanner', 'The till needs an age check': 'id', 'Refuse sale': 'refuse', Cash: 'cash', 'Separate card machine': 'card', 'Did the card payment go through?': 'reader', 'Write this sale down': 'receipt', 'Manager approval': 'people', 'Start shift': 'cash', 'End shift': 'cash', 'The drawer matches': 'done', Find: 'find', 'Switch person': 'people', 'Parked sales': 'park', 'Open drawer without a sale': 'till', 'Recent sales': 'receipt', 'Sales waiting to send': 'receipt', 'Sales are waiting to send': 'receipt', 'Point at the barcode': 'scanner', 'Receipt printer': 'printer', 'Did the drawer open?': 'till', 'Print helper': 'printer', 'Start the print helper': 'printer', 'Drawer and receipts': 'till', 'Card machine': 'card', 'Which card machine?': 'card', 'Shop details': 'count', 'Ordering and emails': 'van', 'Sign everyone else out?': 'phone', 'Two-step sign-in': 'phone', 'Turn off two-step sign-in': 'phone', 'Add this to your authenticator app': 'phone', 'Save these recovery codes': 'shield', 'Check all records': 'shield', 'Nothing was altered': 'shield', 'Something was altered': 'warning', 'Search records': 'find', 'Add supplier': 'van', 'Book in delivery': 'van', 'Some costs went up': 'chart', 'Count or write off': 'count', 'Shelf is empty': 'empty', 'Record incident': 'warning', 'Prepare payslip': 'slip', 'Have you sent the wages?': 'cash', 'Correct a payslip': 'slip', 'Clock out': 'hours', 'What is wrong with these hours?': 'hours', 'Change password': 'shield', 'Add product': 'basket', 'Edit product': 'basket', 'Add person': 'people', 'Add category': 'basket' };
function ask({ title, pic = PIC[title], body = '', ok = 'Save', cancel = 'Cancel', save = async d => d, ready }) {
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
const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const money = (label, name, value, attrs = '') => field(label + ' (£)', name, value == null ? '' : pounds(value), `inputmode="decimal" autocomplete="off" ${attrs}`);
const select = (label, name, opts, value) => `<label>${label}<select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const check = (label, name, on) => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`;
const choices = (legend, name, opts) => `<fieldset class="choices"><legend>${legend}</legend>${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" required>${esc(t)}</label>`).join('')}</fieldset>`;
const choices2 = (legend, opts) => `<fieldset class="choices"><legend>${legend}</legend>${opts.map(([k, t, on]) => `<label><input type="checkbox" name="p_${k}" ${on ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>`;
const nothing = (text, pic) => `<div class="none">${bit(pic)}<p>${text}</p></div>`;
const table = (heads, rows, none, pic) => rows.length ? `<div class="scroll"><table><thead><tr>${heads.map(h => `<th class="${h[0] === '#' ? 'num' : ''}">${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${heads[i][0] === '#' ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : pic ? nothing(none, pic) : `<p class="muted">${none}</p>`;
const btn = (act, label, data = {}, cls = '') => `<button class="${cls}" data-act="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;

/** The top of a screen: what it is, one line about right now, the main buttons and a picture. */
const top = (title, line, pic, actions = '') => `<section class="scene page"><div><h1>${title}</h1><p>${line}</p>${actions ? `<div class="notes">${actions}</div>` : ''}</div>${scene(pic)}</section>`;
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const progress = (done, all) => `<div class="goal" role="img" aria-label="${done} of ${all} done"><i style="width:${all ? Math.round(done / all * 100) : 100}%"></i></div>`;

/* ---------- The Stokzo look ---------- */
const NAME = 'stokzo'; // change the app's name here, and in index.html and app.webmanifest
/** How long the stock bar is: stock against what is needed until a week after the next delivery. */
const level = (p, taken = 0) => { const full = Math.max(1, p.reorderAt + p.perDay * 7); return Math.max(0, Math.min(1, (p.stock - taken) / full)); };
const ICON = {
  home: '<path d="M4 11l8-7 8 7v9H4zM10 20v-5h4v5"/>', truck: '<path d="M2 6h11v10H2zM13 10h4l4 3v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>', count: '<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',
  till: '<rect x="3" y="10" width="18" height="10" rx="2"/><path d="M6 10V4h9v6M9 15h6"/>', stock: '<path d="M10 2h4v5c0 2 3 3 3 6v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-7c0-3 3-4 3-6zM7 15h10"/>', dashboard: '<path d="M5 3h14l-2 16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zM6 11h12"/>',
  reports: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>', setup: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', fix: '<path d="M4 6v12M8 6v12M11 6v5M15 6v4M19 6v3M12 20l1-4 6-6 3 3-6 6z"/>',
  team: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-5 3-7 7-7s7 2 7 7M16 4a4 4 0 0 1 0 8M19 14c2 1 3 3 3 7"/>', mine: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>', log: '<path d="M6 3h9l4 4v14H6zM10 12h5M10 16h5"/>', more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
const night = v => { document.documentElement.dataset.theme = v ? 'dark' : 'light'; };
const accent = v => { document.documentElement.dataset.accent = v; };
night(store.get('night', false)); accent(store.get('look', 'ember').replace('mint', 'ember'));
const motion = v => { document.documentElement.dataset.motion = v ? 'on' : 'off'; };
motion(store.get('motion', true)); // white unless this device chooses otherwise
const still = matchMedia('(prefers-reduced-motion:reduce)'), calm = { get matches() { return still.matches || document.documentElement.dataset.motion === 'off'; } };

/* ---------- State ---------- */
const S = { me: null, products: [], view: 'till', online: true, find: '', data: null, basket: store.get('basket', []), parked: store.get('parked', []), queue: store.get('queue', []), age: null, attempt: null, saleId: null, busy: false };
const byId = id => S.products.find(p => p.id === Number(id));
const cat = id => S.me.categories.find(c => c.id === Number(id));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: S.me.shop.timezone }).format(new Date());
const daysAgo = n => new Date(Date.parse(today()) - n * 864e5).toISOString().slice(0, 10);
function setOnline(v) { if (S.online !== v) { S.online = v; netBar(); if (v) sync(); } }

async function load() {
  try {
    S.me = await api('/me'); S.products = await api('/products');
    store.set('cache', { me: S.me, products: S.products });
  } catch (e) {
    if (!e.offline) { S.me = null; return; }
    const c = store.get('cache'); if (c) { S.me = c.me; S.products = c.products; }
  }
}
async function refreshProducts() { S.products = await api('/products'); store.set('cache', { me: S.me, products: S.products }); }

/* ---------- Frame ---------- */
const can = p => !S.me.user.perms || S.me.user.perms[p];
const VIEWS = {
  home: ['Home', u => rank(u) < 3], dashboard: ['Today', u => u.reports], till: ['Till', () => can('sell')], stock: ['Stock', () => true], reports: ['Reports', u => u.reports],
  team: ['Team and pay', u => rank(u) > 2], fix: ['Manual sales', u => rank(u) > 1], log: ['Records', u => rank(u) > 1], setup: ['Set up', u => rank(u) > 2], mine: ['My work', () => true],
};
/** Owners and employees share the shop floor. The rest of the menu depends on the role. */
const MENU = {
  owner: [['', ['dashboard']], ['Shop floor', ['till', 'stock']], ['Owner', ['reports', 'team', 'fix', 'log', 'setup']], ['Me', ['mine']]],
  team: [['', ['home']], ['Shop floor', ['till', 'stock']], ['Me', ['mine']], ['Manager', ['dashboard', 'reports', 'fix', 'log']]],
};
const menu = () => MENU[rank(S.me.user) > 2 ? 'owner' : 'team'].map(([t, v]) => [t, v.filter(k => VIEWS[k][1](S.me.user))]).filter(g => g[1].length);
const firstView = () => (rank(S.me.user) > 2 ? 'dashboard' : 'home');
const roleName = u => (u.auth === 'pin' ? 'Till PIN' : { owner: 'Owner', manager: 'Manager', staff: 'Employee' }[u.role]);
const rank = u => (u.auth === 'pin' ? 1 : { staff: 1, manager: 2, owner: 3 }[u.role]);

function draw() {
  if (!S.me) return drawLogin();
  const u = S.me.user;
  if (!VIEWS[S.view][1](u)) S.view = firstView();
  const groups = menu(), flat = groups.flatMap(g => g[1]), dock = flat.length > 5 ? 4 : 5; // phones show the first few, then More
  $('#app').innerHTML = `<header><span class="logo" role="img" aria-label="Stokzo">${NAME}</span><strong>${esc(S.me.shop.name)}</strong>${btn('find', 'Find')}<button class="me" data-act="person_menu"><span>${esc(u.name.split(' ')[0])}</span><small>${roleName(u)}</small></button></header>
    ${S.me.shop.practice ? '<div class="net practice">Practice card machine. No card money is being taken.</div>' : ''}<div id="net"></div>
    <div class="frame"><div class="rail"><nav aria-label="Main">${groups.map(([t, v]) => (t ? `<small class="rest">${t}</small>` : '') + v.map(k => `<button class="${flat.indexOf(k) >= dock ? 'rest' : ''}" data-act="go" data-view="${k}" ${k === S.view ? 'aria-current="page"' : ''}>${icon(k)}${VIEWS[k][0]}</button>`).join('')).join('')}${flat.length > dock ? `<button class="extra" data-act="more_views" ${flat.indexOf(S.view) >= dock ? 'aria-current="page"' : ''}>${icon('more')}More</button>` : ''}</nav></div>
    <main id="view" class="${S.view === 'till' ? 'wide' : ''}"></main></div>`;
  netBar(); show();
}
function netBar() {
  const n = $('#net'); if (!n) return;
  const stuck = S.queue.filter(q => q.error).length;
  n.className = S.online && !S.queue.length ? '' : 'net';
  n.innerHTML = n.className ? `<span>${S.online ? '' : 'No connection. You can keep selling for cash or on a separate card machine. '}${S.queue.length ? `${S.queue.length} sale${S.queue.length > 1 ? 's' : ''} saved on this till, waiting to send.` : ''}${stuck ? ` ${stuck} need checking.` : ''}</span>${S.queue.length ? btn('queue', 'See them') : ''}` : '';
}
let showing = 0;
async function show() {
  const v = $('#view'), id = ++showing;
  if (S.view === 'till') return drawTill();
  if (!v.innerHTML) v.innerHTML = '<p class="muted">Loading</p>';
  try { const html = await SCREENS[S.view](); if (id === showing) { v.innerHTML = html; if (S.view === 'dashboard') { count($('.lead h1'), S.lastSales ?? 0, S.sales); S.lastSales = S.sales; } } }
  catch (e) { if (id === showing && $('#view')) v.innerHTML = `<div class="panel"><p>${esc(e.message)}</p>${btn('reload', 'Try again')}</div>`; }
}
/* ---------- Before signing in: the home page and two doors ---------- */
const DOORS = {
  owner: { title: 'Owner sign-in', line: 'Your shop, from anywhere.', other: 'team', swap: 'I work here', forgot: 'Forgotten your password? Whoever runs your server can reset it.' },
  team: { title: 'Employee sign-in', line: 'Your shift, your hours, your pay.', other: 'owner', swap: 'I own the shop', forgot: 'Forgotten your password? Ask the owner to set a new one.' },
};
const DEMO = [['Merlot 75cl', 'Merlot', 899, 9], ['Pale ale 500ml', 'Pale ale', 250, 12], ['Bag of ice 2kg', 'Ice', 250, 3], ['Salted crisps 150g', 'Crisps', 225, 4]].map(([name, short, price, full]) => ({ name, short, price, stock: full, full }));
/** Greeting for the time at the shop. */
const greeting = () => { const h = shopHour(); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${esc(S.me.user.name.split(' ')[0])}`; };
const shopHour = () => Number(new Date().toLocaleTimeString('en-GB', { timeZone: S.me.shop.timezone, hour: '2-digit', hour12: false }).slice(0, 2)) % 24;
let demoTimer, clockTimer, demoSold = 0;
const picOf = p => (p ? goodsArt(p.category, p.name, p.id) : bit('basket'));
const card = (name, price, left, l, low, badge, extra = '', attrs = '', pic = '') => `<button class="item" ${attrs} style="--l:${l.toFixed(3)}">${pic}<span>${esc(name)}${extra}</span><span class="foot"><b>${gbp(price)}</b><span class="${low ? 'low' : ''}">${left > 0 ? `${left} left` : 'None left'}</span></span>${badge ? `<span class="in" aria-label="${badge} in basket">${badge}</span>` : ''}<i class="level ${low ? 'low' : ''}"></i></button>`;
function drawLogin() {
  clearInterval(demoTimer); clearInterval(clockTimer);
  const door = DOORS[location.hash.slice(1)];
  if (door) drawDoor(location.hash.slice(1), door); else drawFront();
}
function drawFront() {
  const ticks = l => `<ul>${l.map(x => `<li>${x}</li>`).join('')}</ul>`, low = p => p.stock <= Math.ceil(p.full * .25);
  DEMO.forEach(p => { p.stock = p.full; }); demoSold = 0;
  $('#app').innerHTML = `<div class="front"><header><span class="logo" role="img" aria-label="Stokzo">${NAME}</span><a class="btn" href="#team">Employee sign-in</a><a class="btn go" href="#owner">Owner sign-in</a></header>
    <section class="hero"><h1>Your whole shop, on one screen</h1><div><p>Stokzo is the till, stockroom and staff room for off-licences and corner shops. Sell something and the shelf, the takings and the order list all change together.</p><div class="notes"><a class="btn go" href="#owner">I own the shop</a><a class="btn" href="#team">I work here</a></div></div>
      <div class="demo">${streetArt(DEMO)}<div class="lead tally"><span id="said" aria-live="off">Tap a shelf to sell from it</span><b>£0.00</b></div></div></section>
    <section class="day"><h2>From first delivery to last customer</h2><ol>${[['delivery', 'Morning', 'Book in the delivery', 'Scan the boxes and every shelf count goes up.'], ['scan', 'Afternoon', 'Sell, however it scans', 'Cash, card or split, with age checks built in.'], ['stock', 'Evening', 'Know what is running out', 'The order list is ready before the shelf is empty.'], ['close', 'Close', 'Count up and go home', 'Expected cash against counted cash, then a summary by email.']].map(([k, w, t, d]) => `<li><div>${moment(k)}</div><small>${w}</small><h3>${t}</h3><p>${d}</p></li>`).join('')}</ol></section>
    <section class="doors"><h2>One shop, two ways in</h2>
      <a class="door" href="#owner"><div class="pic">${ownerArt()}</div><h3>Owner</h3><p>See and run everything, from anywhere.</p>${ticks(['Live sales, profit and VAT', 'Staff, permissions, hours and pay', 'Reports, records and equipment'])}<span>Owner sign-in</span></a>
      <a class="door" href="#team"><div class="pic">${counterArt()}</div><h3>Employee</h3><p>Only what you need for your shift.</p>${ticks(['Till, deliveries and stock counts', 'Clock in, clock out and check your hours', 'Download your payslips'])}<span>Employee sign-in</span></a></section>
    <section class="calm"><h2>When something goes wrong, keep selling</h2><dl>${[['scan', 'It will not scan', 'Pick a category, type the price, tap a reason. Match it to a product later.'], ['offline', 'The internet drops', 'Sales stay safely on the till and send themselves when it is back.'], ['drawer', 'The drawer will not open', 'The till says so straight away, while the customer is still there.']].map(([k, t, d]) => `<div>${trouble(k)}<dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl></section>
    <section class="lead last"><div><h2>Open up with Stokzo</h2><p>Choose how you are signing in.</p><div class="notes"><a class="btn" href="#owner">I own the shop</a><a class="btn clear" href="#team">I work here</a></div></div>${teamArt()}</section></div>`;
  const shop = $('.demo .street');
  const paint = i => { const p = DEMO[i], t = shop.querySelector(`[data-left="${i}"]`); [...shop.querySelectorAll(`[data-unit="${i}"]`)].forEach((u, k) => u.classList.toggle('gone', k >= p.stock)); t.textContent = p.stock ? `${p.stock} left` : 'Reorder'; t.classList.toggle('low', low(p)); };
  const sell = i => {
    if (!shop.isConnected) return clearInterval(demoTimer);
    const p = DEMO[i]; if (!p.stock) { p.stock = p.full; paint(i); $('#said').textContent = `${p.short} delivered`; return; }
    const was = demoSold; p.stock--; demoSold += p.price; paint(i); $('#said').textContent = `${p.short} sold`;
    if (calm.matches) $('.tally b').textContent = gbp(demoSold); else count($('.tally b'), was, demoSold);
  };
  const pick = e => { const g = e.target.closest?.('[data-demo]'); if (g) { e.preventDefault(); clearInterval(demoTimer); sell(Number(g.dataset.demo)); } };
  shop.onclick = pick; shop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') pick(e); };
  let turn = 0; demoTimer = setInterval(() => { if (!document.hidden && !calm.matches) sell([0, 1, 3, 1, 2, 0, 1][turn++ % 7]); }, 1900);
}
function drawDoor(who, d) {
  $('#app').innerHTML = `<div class="login ${who}"><aside><a class="logo" href="#" aria-label="Stokzo home">${NAME}</a><div class="view">${who === 'team' ? counterArt() : ownerArt()}<p>${d.line}</p>${who === 'team' ? '<div class="clock"><b></b><span></span></div>' : ''}</div></aside>
    <main><form id="login"><h1>${d.title}</h1>${field('Email', 'email', '', 'type="email" autocomplete="username" required')}${field('Password', 'password', '', 'type="password" autocomplete="current-password" required')}<div class="err" role="alert"></div><button class="go">Sign in</button><p>${d.forgot}</p><a href="#${d.other}">${d.swap}</a></form></main></div>`;
  if (who === 'team') { const tick = () => { const c = $('.clock'); if (!c) return clearInterval(clockTimer); const n = new Date(); c.children[0].textContent = n.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); c.children[1].textContent = n.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); const m = n.getMinutes() * 6; $('[data-hand=m]')?.setAttribute('transform', `rotate(${m})`); $('[data-hand=h]')?.setAttribute('transform', `rotate(${(n.getHours() % 12) * 30 + m / 12})`); }; tick(); clockTimer = setInterval(tick, 5000); }
  const form = $('#login');
  form.onsubmit = async e => {
    e.preventDefault(); const b = form.querySelector('.go'); b.disabled = true;
    try {
      const r = await api('/login', { ...Object.fromEntries(new FormData(form)), as: who });
      if (r.needsCode) {
        if (!form.elements.code) form.querySelector('.err').insertAdjacentHTML('beforebegin', field('Code from your authenticator app, or a recovery code', 'code', '', 'autocomplete="one-time-code" required'));
        form.elements.code.focus(); return;
      }
      await load(); S.view = firstView(); clearInterval(clockTimer); draw(); listen(); sync();
    } catch (x) { form.querySelector('.err').textContent = x.message; } finally { b.disabled = false; }
  };
}
addEventListener('hashchange', () => { if (!S.me) { drawLogin(); scrollTo(0, 0); } });

/* ---------- Till ---------- */
const priced = l => (l.manual ? l.price * l.qty : lineTotal(byId(l.productId)?.price ?? l.price, l.qty, byId(l.productId)?.offerQty, byId(l.productId)?.offerPrice));
const total = () => S.basket.reduce((t, l) => t + priced(l), 0);
const ruleOf = l => cat(l.manual ? l.categoryId : byId(l.productId)?.categoryId)?.rule ?? 'none';
const saveBasket = () => store.set('basket', S.basket);
function basketChanged() { S.saleId = null; S.approver = null; saveBasket(); drawTill(); }

function add(p, qty = 1) {
  if (!canChange()) return;
  if (!S.basket.length) S.age = null; // every customer gets their own age check
  const l = S.basket.find(x => x.productId === p.id);
  if (l) l.qty += qty; else S.basket.push({ productId: p.id, name: p.name, price: p.price, qty });
  S.find = ''; basketChanged();
}
function canChange() { if (S.attempt || S.busy) { toast('Finish the card payment first'); return false; } return true; }
function scan(raw) {
  if (SC.prefix && raw.startsWith(SC.prefix)) raw = raw.slice(SC.prefix.length);
  const code = normaliseScan(raw), forms = barcodeForms(code);
  const p = S.products.find(x => x.codes.some(c => forms.includes(c)));
  if (p) return add(p);
  const hits = search(raw);
  if (!/^\d{8,}$/.test(code) && hits.length === 1) return add(hits[0]);
  if (!/^\d{8,}$/.test(code) && hits.length) return;
  manual({ barcode: /^\d{8,14}$/.test(code) ? code : '', name: /^\d+$/.test(code) ? '' : raw, misread: /^\d{8,14}$/.test(code) && !validBarcode(code) });
}
const search = q => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return S.products.filter(p => w.every(x => p.name.toLowerCase().includes(x) || p.codes.some(c => c.includes(x)))); };

const inBasket = id => S.basket.reduce((t, l) => t + (l.productId === id ? l.qty : 0), 0);
let shown = {}; // the level each line is drawn at, so changes can move
function shelfHtml() {
  const list = S.find ? search(S.find) : S.tap ? S.products.filter(p => p.categoryId === S.tap) : S.products.filter(p => p.quick);
  return list.slice(0, 40).map(p => {
    const left = p.stock - inBasket(p.id), f = shown[p.id] ?? level(p, inBasket(p.id));
    return card(p.name, p.price, left, f, left <= p.reorderAt, inBasket(p.id), p.offerQty ? `<span class="offer">${p.offerQty} for ${gbp(p.offerPrice)}</span>` : '', `data-act="add" data-id="${p.id}"`, picOf(p));
  }).join('') || `<p class="muted">${S.find ? 'Nothing matches. Press Enter to sell it manually.' : S.tap ? 'No products in this category yet.' : 'Quick items appear here. Mark a product as a quick item in Stock.'}</p>`;
}
/** Move every stock line to its real level. */
function pour() {
  requestAnimationFrame(() => document.querySelectorAll('.item').forEach(b => {
    const p = byId(b.dataset.id); if (!p) return; const f = level(p, inBasket(p.id));
    if (shown[p.id] != null && Math.abs(shown[p.id] - f) > .001) { b.classList.add('changed'); if (S.tapAt) { b.style.setProperty('--tx', `${S.tapAt[0] * 100}%`); b.style.setProperty('--ty', `${S.tapAt[1] * 100}%`); } }
    shown[p.id] = f; b.style.setProperty('--l', f.toFixed(3));
  }));
}
/** Roll a figure to its new value. The final number is always exact. */
function count(el, from, to) {
  if (!el || from === to || calm.matches) return;
  const t0 = performance.now(), step = t => { if (!el.isConnected) return; const k = Math.min(1, (t - t0) / 260); el.textContent = gbp(Math.round(from + (to - from) * k)); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function sold(head, note) {
  $('#sold')?.remove(); const b = document.createElement('button'); b.id = 'sold'; b.setAttribute('aria-live', 'assertive');
  b.innerHTML = `${bit('sold')}<div><span>${esc(note)}</span><b>${esc(head)}</b></div>`; b.onclick = () => b.remove(); document.body.append(b); setTimeout(() => b.remove(), 4200);
}
let payWatch;
function drawTill() {
  if (S.view !== 'till' || !$('#view')) return;
  const n = S.basket.reduce((t, l) => t + l.qty, 0);
  $('#view').innerHTML = `<div class="till"><section aria-label="Products"><div class="scan"><input id="scan" value="${esc(S.find)}" aria-label="Scan a barcode or type a name" placeholder="Scan, or type a name or number" autocomplete="off" enterkeyhint="done">${'BarcodeDetector' in window ? btn('camera', 'Use camera') : ''}${btn('manual', 'Won’t scan')}</div><div class="taps" role="group" aria-label="Categories"><button data-act="tap" data-id="0" aria-pressed="${!S.tap}">Quick</button>${S.me.categories.filter(c => S.products.some(p => p.categoryId === c.id)).map(c => `<button data-act="tap" data-id="${c.id}" aria-pressed="${S.tap === c.id}">${esc(c.name)}</button>`).join('')}</div><div class="shelf">${shelfHtml()}</div></section>
  <section class="basket" aria-label="Basket"><h2>Basket ${n ? btn('clear', 'Clear', {}, 'plain') : ''}</h2>
  ${S.basket.length ? `<ul class="lines">${S.basket.map((l, i) => `<li class="${i === S.basket.length - 1 && S.basket.length > S.drawn ? 'new' : ''}">${l.manual ? goodsArt(cat(l.categoryId)?.name, l.name, l.categoryId) : picOf(byId(l.productId))}<div>${esc(l.name)}<small>${l.manual ? esc(REASONS[l.reason]) : gbp(byId(l.productId)?.price ?? l.price) + ' each'}</small></div><div class="qty"><button data-act="less" data-i="${i}" aria-label="One less ${esc(l.name)}">−</button><span>${l.qty}</span><button data-act="more" data-i="${i}" aria-label="One more ${esc(l.name)}">+</button></div><div class="num">${gbp(priced(l))}</div></li>`).join('')}</ul>` : `<div class="empty">${bit('basket')}<p>Scan an item to start a sale.</p></div>`}
  <div class="checkout"><div class="total"><span>${n} item${n === 1 ? '' : 's'}</span><b>${gbp(total())}</b></div>
  <div class="pay"><button class="go" data-act="pay" data-how="cash" ${n ? '' : 'disabled'}>Cash</button><button class="go" data-act="pay" data-how="card" ${n ? '' : 'disabled'}>Card</button></div></div>
  <div class="more">${n ? btn('park', 'Park sale', {}, 'plain') : ''}${S.parked.length ? btn('unpark', `Parked (${S.parked.length})`, {}, 'plain') : ''}${btn('refuse', 'Refuse sale', {}, 'plain')}${can('drawer') ? btn('drawer', 'Open drawer', {}, 'plain') : ''}${btn('recent', 'Recent sales', {}, 'plain')}${S.me.shift ? btn('endShift', 'End shift', {}, 'plain') : btn('startShift', 'Start shift', {}, 'plain')}</div></section></div>${n ? `<button class="jump" data-act="jump"><span>${n} item${n === 1 ? '' : 's'} in basket</span><b>${gbp(total())}</b></button>` : ''}`;
  S.drawn = S.basket.length; pour();
  $('.till').style.setProperty('--top', `${Math.round($('.till').getBoundingClientRect().top + scrollY)}px`);
  // On a phone, the shortcut to the basket hides once the pay buttons are on screen.
  payWatch?.disconnect(); if ($('.jump')) (payWatch = new IntersectionObserver(e => $('.jump')?.classList.toggle('away', e[0].intersectionRatio > .98), { rootMargin: '0px 0px -60px', threshold: [0, .5, 1] })).observe($('.pay')); count($('.total b'), S.lastTotal ?? 0, total()); S.lastTotal = total();
  const i = $('#scan');
  let lastKey = 0, quick = 0;
  i.oninput = () => {
    const gap = performance.now() - lastKey; lastKey = performance.now(); quick = gap < SC.gap ? quick + 1 : 0;
    // Some scanners send no key at the end. A fast burst followed by a pause is a scan.
    if (SC.end === 'none') { clearTimeout(scanTimer); if (quick >= 5) scanTimer = setTimeout(() => { const v = i.value.trim(); if (v.length >= 6) { S.find = v; scan(v); } }, 120); } S.find = i.value.trim(); $('.shelf').innerHTML = shelfHtml(); pour(); };
  i.onkeydown = e => { if ((e.key === 'Enter' || (e.key === 'Tab' && SC.end === 'Tab' && quick >= 5)) && i.value.trim()) { e.preventDefault(); const v = i.value.trim(); S.find = v; scan(v); } };
  if (matchMedia('(pointer:fine)').matches && !$('#dlg').open) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
// Scanners type like a keyboard. Catch a scan even when nothing is selected.
let typed = '', last = 0, scanTimer;
const SC = store.get('scanner', { prefix: '', end: 'Enter', gap: 80 }); // learned by the scanner test, kept on this till
document.addEventListener('keydown', e => {
  if (S.view !== 'till' || !S.me || $('#dlg').open || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.timeStamp - last > SC.gap) typed = '';
  last = e.timeStamp;
  if (e.key === SC.end && typed.length >= 6) { e.preventDefault(); scan(typed); typed = ''; }
  else if (e.key.length === 1) { typed += e.key; if (SC.end === 'none') { clearTimeout(scanTimer); scanTimer = setTimeout(() => { if (typed.length >= 6) scan(typed); typed = ''; }, 120); } }
});

const manual = async ({ barcode = '', name = '', misread } = {}) => {
  if (!canChange()) return;
  await ask({ title: 'Sell without a scan', ok: 'Add to basket',
    body: `${barcode ? `<p>${misread ? `The number ${esc(barcode)} looks misread. Check it, or carry on below.` : `${esc(barcode)} is not on the system yet. The owner can match it later.`}</p>` : ''}
      ${choices('What is it?', 'categoryId', S.me.categories.map(c => [c.id, c.name]))}${money('Price each', 'price', null, 'required')}
      ${choices('Why can’t it scan?', 'reason', Object.entries(REASONS))}<div class="row">${field('Name (optional)', 'name', name, 'maxlength="80"')}${field('Number under barcode (optional)', 'barcode', barcode, 'inputmode="numeric" maxlength="14"')}</div>${field('Note (needed for Other)', 'note', '', 'maxlength="200"')}`,
    ready: f => { if (barcode) f.querySelector('[value=not_found]').checked = true; },
    save: async d => {
      const price = pence(d.price, 'Price'); if (!price) throw new Error('Enter a price');
      if (d.reason === 'other' && !d.note.trim()) throw new Error('Add a short note');
      const code = d.barcode.trim(), known = code && S.products.find(p => p.codes.some(c => barcodeForms(code).includes(c)));
      if (known && d.reason !== 'price_differs') { add(known); toast(`Found it: ${known.name}`); return; }
      if (!S.basket.length) S.age = null;
      S.basket.push({ manual: true, categoryId: Number(d.categoryId), price, qty: 1, reason: d.reason, name: d.name.trim() || cat(d.categoryId).name, note: d.note.trim() || null, barcode: validBarcode(code) ? code : null });
      S.find = ''; basketChanged();
    } });
};

async function ageCheck() {
  const rules = [...new Set(S.basket.map(ruleOf))].filter(r => r !== 'none');
  // An ID that was fine for beer may not be fine for tobacco added afterwards.
  if (S.age?.method === 'id' && !rules.every(x => oldEnough(x, S.age.dob, today()))) S.age = null;
  if (!rules.length || S.age) return true;
  if (rules.includes('alcohol') && !withinHours(S.me.shop.alcoholFrom, S.me.shop.alcoholTo, new Date().toLocaleTimeString('en-GB', { timeZone: S.me.shop.timezone, hour: '2-digit', minute: '2-digit' }))) { toast(`Alcohol can only be sold from ${S.me.shop.alcoholFrom} to ${S.me.shop.alcoholTo}`); return false; }
  const tobacco = rules.includes('tobacco') && today() >= '2027-01-01';
  const r = await ask({ title: 'The till needs an age check', ok: 'Check date of birth', cancel: 'Back',
    body: `<p>${tobacco ? 'Tobacco cannot be sold to anyone born on or after 1 January 2009. ' : ''}If they look under 25, ask for ID.</p><div class="stack"><button type="button" data-pick="looks25">Clearly 25 or over</button><button type="button" class="stop" data-pick="refuse">No ID, refuse sale</button></div>${field('Date of birth on their ID', 'dob', '', 'type="date" required')}<p class="muted">The date is checked, then forgotten.</p>`,
    save: async d => { if (!rules.every(x => oldEnough(x, d.dob, today()))) throw new Error('Not old enough. Refuse the sale.'); return { method: 'id', dob: d.dob }; } });
  if (!r) return false;
  if (r === 'refuse') { await refuse(); return false; }
  S.age = r === 'looks25' ? { method: 'looks25' } : r; return true;
}
const refuse = async () => {
  const kinds = [...new Set(S.basket.map(l => cat(l.manual ? l.categoryId : byId(l.productId)?.categoryId)?.name))].join(', ');
  await ask({ title: 'Refuse sale', ok: 'Record refusal', body: `${choices('Why?', 'why', [['No ID', 'No ID'], ['Under age', 'Under age'], ['Fake ID', 'Fake ID'], ['Buying for someone under age', 'Buying for someone under age'], ['Drunk', 'Drunk'], ['Abusive', 'Abusive']])}${field('Note (optional)', 'note', '', 'maxlength="300"')}`,
    save: async d => { await api('/log', { kind: 'refusal', detail: d.why + (kinds ? `: ${kinds}` : ''), note: d.note }); if (!S.attempt) { S.basket = []; S.age = null; basketChanged(); } toast('Refusal recorded'); } });
};

const saleLines = () => S.basket.map(l => (l.manual ? { manual: true, categoryId: l.categoryId, price: l.price, qty: l.qty, reason: l.reason, name: l.name, note: l.note, barcode: l.barcode } : { productId: l.productId, qty: l.qty, lineTotal: priced(l) }));

async function pay(how) {
  if (S.busy || !S.basket.length) return;
  S.busy = true;
  try {
    if (!S.me.shift && !(await startShift())) return;
    if (!(await ageCheck())) return;
    // Check everything before touching the card machine.
    if (S.online && !S.attempt) {
      try {
        const c = await api('/sales/check', { lines: saleLines(), age: S.age, approver: S.approver });
        if (c.total !== total()) { await refreshProducts(); drawTill(); toast('A price has changed. Check the new total.'); return; }
      } catch (e) {
        if (e.code === 'over_limit') { if (!(S.approver = await askApprover(e.message))) return; S.busy = false; return pay(how); }
        if (!e.offline) throw e;
      }
    }
    S.saleId ??= uuid();
    const due = total(); let payments;
    if (how === 'cash') { payments = await takeCash(due); if (!payments) return; } else payments = [];
    const left = due - payments.reduce((t, p) => t + p.amount, 0);
    if (left > 0) { const c = await takeCard(left); if (!c) return; payments.push(c); }
    await finish({ id: S.saleId, lines: saleLines(), age: S.age, payments }, payments);
  } catch (e) { toast(e.message); } finally { S.busy = false; }
}
const takeCash = due => ask({ title: 'Cash', ok: 'Take cash',
  body: `<div class="big">${gbp(due)}</div>${money('Cash given', 'given', due, 'required')}<div class="notes">${[...new Set([due, Math.ceil(due / 500) * 500, Math.ceil(due / 1000) * 1000, Math.ceil(due / 2000) * 2000, 5000])].filter(n => n >= due).slice(0, 5).map(n => `<button type="button" data-note="${n}">${gbp(n)}</button>`).join('')}</div><p id="change" aria-live="polite">No change to give</p>`,
  ready: f => {
    const i = f.elements.given, tell = () => { let g; try { g = pence(i.value); } catch { return; } f.querySelector('#change').textContent = g > due ? `Change to give: ${gbp(g - due)}` : g < due ? `${gbp(due - g)} left to pay by card` : 'No change to give'; };
    i.oninput = tell; i.select(); f.querySelectorAll('[data-note]').forEach(b => (b.onclick = () => { i.value = pounds(Number(b.dataset.note)); tell(); }));
  },
  save: async d => { const g = pence(d.given, 'Cash given'); if (!g && due) throw new Error('Enter the cash given'); return [{ method: 'cash', amount: Math.min(g, due), tendered: g }]; } });

async function takeCard(amount) {
  const separate = async why => (await ask({ title: 'Separate card machine', ok: 'Machine says approved', cancel: 'Not approved', body: `<p>${why}Enter this amount on the card machine:</p><div class="big">${gbp(amount)}</div>` })) && { method: 'card_unlinked', amount };
  if (!S.me.shop.linkedCard) return separate('');
  if (!S.online && !S.attempt) return separate('The linked card machine needs a connection. ');
  S.attempt ??= { id: uuid(), amount };
  toast('Ask the customer to tap or insert their card');
  let status, message;
  try { ({ status, message } = await api('/card', S.attempt)); } catch (e) { if (!e.offline) { S.attempt = null; throw e; } status = 'unknown'; }
  while (!['approved', 'declined'].includes(status)) {
    const r = await ask({ title: 'Did the card payment go through?', ok: 'Check again', cancel: null, body: `<p>The result for ${gbp(amount)} is not clear. Look at the card machine before taking another payment, so the customer is not charged twice.</p><button type="button" class="stop" data-pick="no">Cancel this payment</button>` });
    // Cancelling is confirmed by the card company, so the customer can never be charged for it later.
    try { ({ status, message } = r === 'no' ? await api(`/card/${S.attempt.id}/cancel`, {}) : await api('/card/' + S.attempt.id)); if (message) toast(message); } catch (e) { toast(e.message); }
  }
  if (status === 'declined') { S.attempt = null; toast(message ?? 'Card not approved. Try another card or take cash.'); return null; }
  return { method: 'card', amount, attemptId: S.attempt.id };
}
async function finish(sale, payments) {
  let done = null, change = payments.reduce((t, p) => t + (p.method === 'cash' ? p.tendered - p.amount : 0), 0), offline = !S.online;
  if (S.online) {
    try { done = await api('/sales', { ...sale, approver: S.approver }); } catch (e) {
      if (!e.offline && !S.attempt && !payments.some(p => p.method === 'card_unlinked')) throw e;
      offline = true; // paid by card, or the connection dropped: keep the sale safe and send it again
    }
  }
  if (offline) {
    S.queue.push({ ...sale, age: sale.age?.method === 'id' ? { method: 'id_checked' } : sale.age, offline: true, // a date of birth is never saved
      createdAt: new Date().toISOString(), soldBy: S.me.user.id });
    if (!store.set('queue', S.queue)) await ask({ title: 'Write this sale down', body: `<p>This device could not save it. Total: ${gbp(total())}</p>`, ok: 'I have written it down', cancel: null });
  }
  for (const l of S.basket) { const p = byId(l.productId); if (p) p.stock -= l.qty; }
  S.basket = []; S.age = S.attempt = S.saleId = S.approver = null; saveBasket(); drawTill(); netBar();
  const cash = payments.some(p => p.method === 'cash');
  const how = offline ? ` Saved on this till.${cash ? ' Open the drawer with its key.' : ''}` : done && !done.printer && cash ? ' Open the drawer by hand.' : '';
  if (change) sold(gbp(change), `Sold. Give this change.${how}`); else sold('Sold', how.trim() || (cash ? 'Exact cash' : 'Paid by card'));
  watchPrint(done?.printJob, cash);
}
/** If the printer did not do its job, say so while the customer is still there. */
async function watchPrint(job, cash) {
  if (!job) return;
  for (const ms of [2000, 4000]) {
    await new Promise(x => setTimeout(x, ms));
    const j = await api('/print/' + job).catch(() => null);
    if (!j || j.status === 'printed') return;
    if (j.status === 'failed' || ms === 4000) return toast(`${cash ? 'The drawer or receipt did not work. Open the drawer with its key.' : 'The receipt did not print.'}${j.error ? ` (${j.error})` : ''}`);
  }
}
let syncing = false;
async function sync() {
  if (syncing || !S.me) return; syncing = true;
  try {
    for (const q of [...S.queue]) {
      try { await api('/sales', q); S.queue = S.queue.filter(x => x.id !== q.id); }
      catch (e) { if (e.offline || e.status === 401 || e.status >= 500) break; q.error = e.message; }
      store.set('queue', S.queue);
    }
  } finally { syncing = false; netBar(); }
}
const askApprover = async why => {
  const people = S.me.team.filter(t => t.role !== 'staff');
  return ask({ title: 'Manager approval', ok: 'Approve', body: `<p>${esc(why)}</p>${select('Who is approving?', 'userId', people.map(p => [p.id, p.name]))}${field('Their PIN', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off" required')}`, save: async d => ({ userId: Number(d.userId), pin: d.pin }) });
};
const startShift = () => ask({ title: 'Start shift', ok: 'Start shift', body: `<p>Count the cash in the drawer before you start.</p>${money('Cash in the drawer', 'float', null, 'required')}`,
  save: async d => { const float = pence(d.float), r = await api('/shift/open', { float }); S.me.shift = { id: r.id }; store.set('cache', { me: S.me, products: S.products }); drawTill(); } });

/* ---------- Other screens ---------- */
const named = p => `<span class="named">${picOf(p)}<span>${esc(p.name)}</span></span>`, namedBy = name => named(S.products.find(p => p.name === name) ?? { name, id: 0, category: '' });
const COST = p => (p.cost == null ? '' : gbp(p.cost));
/** A fine line of takings by hour. Point at an hour to read it. */
function hourChart(hours, max, now) {
  return `<div class="chart" role="img" aria-label="Sales by hour: ${esc(hours.filter(x => x.s).map(x => `${x.h}:00 ${gbp(x.s)}`).join(', ') || 'none yet')}"><div class="bars" aria-hidden="true">${hours.map(x => `<i style="--v:${x.s > 0 ? Math.max(2, Math.round(x.s / max * 100)) : 0}%"></i>`).join('')}</div><div class="hours" aria-hidden="true">${hours.map(x => `<span class="${x.h === now ? 'now' : ''}">${x.h}<em>${gbp(x.s)}</em></span>`).join('')}</div></div>`;
}
const HINT = { stock: 'empty', reports: 'chart', setup: 'scanner', fix: 'scanner', team: 'people', log: 'shield' };
const SCREENS = {
  async home() {
    await refreshProducts();
    const u = S.me.user, full = u.auth === 'password', [hours, slips] = await Promise.all([api('/my/hours'), full ? api('/my/payslips') : []]);
    const open = hours.find(x => !x.endedAt), low = S.products.filter(p => p.low).slice(0, 6);
    const week = hours.filter(x => x.minutes != null && Date.parse(x.startedAt) > Date.now() - 7 * 864e5).reduce((t, x) => t + x.minutes, 0);
    const steps = [[S.me.clockedIn, S.me.clockedIn ? 'Clocked in' : 'Clock in', 'clock'], can('sell') && [!!S.me.shift, S.me.shift ? 'Till ready' : 'Open the till', 'go', { view: 'till' }], [!low.length, low.length ? 'Check what is running low' : 'Shelves look good', 'go', { view: 'stock' }]].filter(Boolean), left = steps.filter(x => !x[0]).length;
    const quick = [can('sell') && ['go', 'till', 'Open the till', S.me.shift ? 'Your shift is running' : 'Count the drawer to start', { view: 'till' }], can('deliver') && ['receive', 'van', 'Book in delivery', 'Add new stock'], can('adjust') && ['adjust', 'count', 'Count or write off', 'Correct a stock level'], ['empty', 'empty', 'Shelf is empty', 'Tell the owner']].filter(Boolean);
    return `<section class="lead hello"><div><h1>${greeting()}</h1><p>${open ? `Clocked in since ${new Date(open.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'You are not clocked in'}</p>${btn('clock', S.me.clockedIn ? 'Clock out' : 'Clock in')}</div>${counterArt()}</section>
      <div class="quick">${quick.map(([a, i, t, w, d = {}]) => `<button data-act="${a}" ${Object.entries(d).map(([k, v]) => `data-${k}="${v}"`).join(' ')}>${bit(i)}<span><b>${t}</b>${w}</span></button>`).join('')}</div>
      <section class="panel steps"><div><h2>${left ? 'Get your shift going' : 'All set. Have a good shift.'}</h2>${progress(steps.length - left, steps.length)}</div><ul>${steps.map(([ok, t, a, d = {}]) => `<li class="${ok ? 'ok' : ''}">${ok ? `<span>${t}</span>` : btn(a, t, d)}</li>`).join('')}</ul>${left ? '' : bit('done')}</section>
      <div class="cols"><section class="panel tint"><h2>My last 7 days</h2><div class="big">${hm(week)}</div><p>Paid time, after breaks</p>${btn('go', 'See my hours', { view: 'mine' })}</section>
      <section class="panel"><h2>Running low</h2>${table(['Product', '#Left'], low.map(p => [named(p), `<i class="tube low" style="--f:${Math.round(level(p) * 100)}%"></i>${p.stock}`]), 'Nothing is running low.', 'done')}</section>
      <section class="panel"><h2>Latest payslip</h2>${!full ? nothing('Sign in with your password to see your pay.', 'slip') : slips[0] ? `<div class="big">${gbp(slips[0].net)}</div><p>Paid ${slips[0].pay_date}</p><a href="/api/payslips/${slips[0].id}.pdf" download>Download payslip</a>` : nothing('Your payslips will appear here.', 'slip')}</section></div>`;
  },
  async stock() {
    await refreshProducts(); const manager = rank(S.me.user) > 1;
    const [order, exp] = await Promise.all([manager ? api('/stock/order') : {}, api('/stock/expiring')]);
    const low = S.products.filter(p => p.low).length;
    return `${top('Stock', `${many(S.products.length, 'product')}. ${low ? `${low} running low` : 'Nothing is running low'}${exp.length ? `, and ${many(exp.length, 'batch', 'batches')} to sell or clear soon` : ''}.`, 'stock', `${can('deliver') ? btn('receive', 'Book in delivery', {}, 'go') : ''}${can('adjust') ? btn('adjust', 'Count or write off') : ''}${btn('empty', 'Shelf is empty')}${manager ? btn('product', 'Add product') + btn('supplier', 'Add supplier') : ''}`)}
      ${manager ? `<section class="panel"><h2>What to order now</h2>${Object.entries(order).map(([s, items]) => `<h3>${esc(s)}</h3>${table(['Product', '#Left', '#Sold a day', '#Order', '#Cost'], items.map(i => [namedBy(i.name), i.stock, i.perDay, i.suggest ? `<b>${i.suggest}</b> (${i.cases} case${i.cases === 1 ? '' : 's'} of ${i.caseSize})` : 'None', gbp(i.cost)]))}`).join('') || nothing('Nothing is running low. The shelves look good.', 'done')}${Object.keys(order).length ? btn('copyOrder', 'Copy order list') : ''}</section>` : ''}
      ${exp.length ? `<section class="panel"><h2>Expiring within 14 days</h2>${table(['Product', 'Date', '#Booked in', ''], exp.map(e => [namedBy(e.name), e.expires_on, e.qty, btn('clearBatch', 'Dealt with', { id: e.id })]))}</section>` : ''}
      <section class="panel"><h2>All products</h2>${table(['Product', 'Category', '#Price', ...(manager ? ['#Cost'] : []), '#In stock', '#Reorder at'], S.products.map(p => [manager ? `<span class="named">${picOf(p)}${btn('product', esc(p.name), { id: p.id }, 'plain')}</span>` : named(p), esc(p.category), gbp(p.price), ...(manager ? [COST(p)] : []), `${p.low ? '<span class="tag">Low</span> ' : ''}<i class="tube ${p.low ? 'low' : ''}" style="--f:${Math.round(level(p) * 100)}%"></i>${p.stock}`, p.reorderAt]), 'No products yet. Add the first one.', 'empty')}</section>`;
  },
  async dashboard() {
    const d = await api('/dashboard'), max = Math.max(1, ...d.hours.map(h => h.sales)), diff = d.lastWeek ? Math.round(((d.sales - d.lastWeek) / d.lastWeek) * 100) : null;
    const from = Math.min(8, ...d.hours.map(h => h.hour)), to = Math.max(22, ...d.hours.map(h => h.hour)), low = Object.values(d.order).flat();
    S.sales = d.sales;
    const hours = Array.from({ length: to - from + 1 }, (_, i) => ({ h: from + i, s: Math.max(0, d.hours.find(x => x.hour === from + i)?.sales ?? 0) }));
    const on = d.working.length, first = low.length;
    return `<section class="scene"><div><h2>${greeting()}</h2><p>${on ? `${on === 1 ? `${esc(d.working[0].name.split(' ')[0])} is` : `${on} people are`} working now` : 'Nobody is clocked in'}${first ? `, and ${first} product${first === 1 ? ' is' : 's are'} running low.` : '.'}</p><div class="notes">${btn('go', 'Open the till', { view: 'till' }, 'go')}${btn('go', first ? 'See what to order' : 'See stock', { view: 'stock' })}</div></div>${storeArt({ lit: on > 0, name: esc(S.me.shop.name.replace(/ *\(.*\)/, '').slice(0, 30)) })}</section>
      <section class="today" aria-label="Takings today"><div><div class="lead"><h1>${gbp(d.sales)}</h1><p>taken today${diff == null ? '' : `, <b class="${diff < 0 ? 'down' : ''}">${diff === 0 ? 'level with' : `${Math.abs(diff)}% ${diff > 0 ? 'up on' : 'down on'}`}</b> ${gbp(d.lastWeek)} this time last week`}</p></div>
        <dl><div><dt>Gross profit</dt><dd>${gbp(d.profit)}</dd></div><div><dt>VAT in sales</dt><dd>${gbp(d.vat)}</dd></div><div><dt>Sales</dt><dd>${d.transactions}</dd></div></dl></div>${hourChart(hours, max, shopHour())}</section>
      ${d.unmatched ? `<p>Profit leaves out ${gbp(d.unmatched)} of manual sales until you match them.</p>` : ''}
      ${d.insights.length ? `<section class="panel"><h2>Worth knowing</h2><ul class="know">${d.insights.map(i => `<li class="${i.level}"><button data-act="go" data-view="${VIEWS[i.view]?.[1](S.me.user) ? i.view : 'dashboard'}">${bit(HINT[i.view] ?? 'chart')}<span><b>${esc(i.title)}</b><span>${esc(i.why)}</span></span></button></li>`).join('')}</ul></section>` : ''}
      <div class="cols"><section class="panel"><h2>Needs your attention</h2>${d.attention.length ? `<ul class="todo">${d.attention.map(a => `<li><button data-act="go" data-view="${VIEWS[a.view][1](S.me.user) ? a.view : 'dashboard'}"><span>${esc(a.text[0].toUpperCase() + a.text.slice(1))}</span><b>${a.count}</b></button></li>`).join('')}</ul>` : nothing('All clear. Nothing needs you right now.', 'shield')}</section>
      <section class="panel"><h2>Best sellers today</h2>${table(['Product', '#Sold', '#Taken'], d.top.map(t => [namedBy(t.name), t.qty, gbp(t.sales)]), 'No sales yet today.', 'till')}</section>
      <section class="panel"><h2>Running low</h2>${table(['Product', '#Left', '#Order'], low.slice(0, 8).map(i => [namedBy(i.name), i.stock, i.suggest]), 'Nothing is running low.', 'done')}${low.length > 8 ? `<p>${low.length - 8} more in Stock.</p>` : ''}</section>
      <section class="panel"><h2>Working now</h2>${table(['Name', 'Since'], d.working.map(w => [esc(w.name), when(w.since)]), 'Nobody is clocked in.', 'hours')}</section>
      <section class="panel"><h2>Cash that should be in drawers</h2>${table(['Shift', '#Expected'], d.drawers.map(s => [`${esc(s.name)}, since ${when(s.openedAt)}`, gbp(s.expected)]), 'No shift is open.', 'cash')}</section></div>`;
  },
  async reports() {
    const q = (S.report ??= { from: daysAgo(27), to: today(), group: 'day' }), r = await api('/reports?' + new URLSearchParams(q)), t = r.totals, pay = q.group === 'payment';
    const opts = [['day', 'By day'], ['week', 'By week'], ['month', 'By month'], ['year', 'By year'], ['hour', 'By hour of day'], ['category', 'By category'], ['product', 'By product'], ['staff', 'By person'], ['payment', 'By payment type']];
    const label = x => (q.group === 'day' ? new Date(`${x}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : esc(x));
    const best = [...r.rows].sort((a, b) => b.sales - a.sales)[0], says = { day: 'Best day', week: 'Best week', month: 'Best month', year: 'Best year', hour: 'Busiest hour', category: 'Top category', product: 'Top seller' }[q.group];
    return `${top('Sales and revenue', best && says ? `${says}: ${label(best.label)}, ${gbp(best.sales)}.` : 'Choose dates to see where the money comes from.', 'reports')}<form id="rep" class="bar">${field('From', 'from', q.from, 'type="date" required')}${field('To', 'to', q.to, 'type="date" required')}${select('Show', 'group', opts, q.group)}<button class="go">Show report</button></form>
      <section class="panel takings"><div class="main"><b>${gbp(t.sales)}</b>revenue including VAT</div><div><b>${gbp(t.sales - t.vat)}</b>before VAT</div><div><b>${gbp(t.vat)}</b>VAT in sales</div><div><b>${gbp(t.profit)}</b>gross profit</div><div><b>${gbp(t.wages)}</b>gross pay on payslips</div><div><b>${gbp(t.waste)}</b>written off</div></section>
      <p>Before rent, bills, employer costs and card fees.${t.unmatched ? ` Profit leaves out ${gbp(t.unmatched)} of manual sales with no cost yet.` : ''}</p>
      <section class="panel"><div class="bar"><h2>${opts.find(o => o[0] === q.group)[1]}</h2><a href="/api/reports?${esc(new URLSearchParams({ ...q, format: 'csv' }))}" download>Download spreadsheet (CSV)</a></div>
      ${pay ? table(['Paid by', '#Payments', '#Taken'], r.rows.map(x => [esc(x.label), x.count, gbp(x.sales)]), 'No sales in these dates.', 'chart') : table(['', '#Items', '#Revenue', '#VAT', '#Gross profit'], r.rows.map(x => [q.group === 'product' ? namedBy(x.label) : label(x.label), x.items, gbp(x.sales), gbp(x.vat), gbp(x.profit)]), 'No sales in these dates.', 'chart')}</section>`;
  },
  async fix() {
    const list = (S.data = await api('/manual'));
    return `${top('Manual sales to match', list.length ? `${many(list.length, 'sale')} to match. Each match corrects your stock and profit, and teaches the till any new barcode.` : 'When something is sold without a scan, match it to its product here.', 'match')}<section class="panel">${table(['When', 'Sold as', '#Price', 'Why', ''], list.map(l => [when(l.created_at) + `<br><span class="muted">${esc(l.seller)}</span>`, `${l.qty} x ${esc(l.name)}<br><span class="muted">${esc(l.category)}${l.barcode ? ', ' + esc(l.barcode) : ''}</span>`, gbp(l.unit_price), esc(REASONS[l.manual_reason]) + (l.note ? `: ${esc(l.note)}` : ''), btn('match', 'Match', { id: l.id }, 'go')]), 'All matched. Your stock figures are up to date.', 'done')}</section>`;
  },
  async team() {
    const [staff, hours, slips] = await Promise.all([api('/staff'), api('/hours'), api('/payslips')]); S.data = { staff, hours, slips };
    const people = staff.filter(u => u.active).length, check = hours.filter(h => h.endedAt && !h.approved).length, drafts = slips.filter(p => p.status === 'draft').length;
    return `${top('Team and pay', `${people === 1 ? '1 person' : `${people} people`} on the team. ${check ? `${many(check, 'shift')} to approve${drafts ? `, ${many(drafts, 'payslip')} to finish` : ''}.` : drafts ? `${many(drafts, 'payslip')} to finish.` : 'Hours and pay are up to date.'}`, 'team', `${btn('draft', 'Prepare payslip', {}, 'go')}${btn('person', 'Add person')}`)}
      <section class="panel"><h2>People</h2>${table(['Name', 'Role', '#Pay', ''], staff.map(u => [btn('person', esc(u.name), { id: u.id }, 'plain') + (u.active ? '' : ' (left)'), u.role, u.payRate ? `${gbp(u.payRate)} ${u.payType === 'hourly' ? 'an hour' : 'a year'}` : 'Not set', u.belowMinimum ? '<span class="bad">Below minimum wage</span>' : '']))}</section>
      <section class="panel"><h2>Hours to approve and pay</h2>${table(['Name', 'Started', 'Finished', '#Paid time', ''], hours.map(h => [esc(h.name) + (h.query ? `<br><span class="bad">Asked: ${esc(h.query)}</span>` : ''), when(h.startedAt), h.endedAt ? when(h.endedAt) : 'Working now', hm(h.minutes), h.endedAt ? btn('hours', h.approved ? 'Approved, edit' : 'Check and approve', { id: h.id }) : '']), 'No unpaid hours.', 'hours')}</section>
      <section class="panel"><h2>Payslips</h2>${table(['Name', 'Period', '#Net pay', 'Status', ''], slips.map(p => [esc(p.name) + (p.correction_of ? '<br><span class="muted">Correction</span>' : ''), `${p.period_from} to ${p.period_to}`, gbp(p.net), p.status === 'draft' ? '<span class="tag">Draft</span>' : p.wages_sent_at ? 'Wages sent' : 'Issued', `<div class="notes">${p.status === 'draft' ? btn('slip', 'Edit and issue', { id: p.id }, 'go') : `<a href="/api/payslips/${p.id}.pdf" download>Download</a>${p.wages_sent_at ? '' : btn('sent', 'Mark wages sent', { id: p.id })}${btn('correct', 'Correct', { id: p.id })}`}</div>`]), 'No payslips yet. Approve some hours, then prepare one.', 'slip')}</section>`;
  },
  async setup() {
    const [c, safe] = await Promise.all([api('/settings'), api('/safety')]); S.data = c;
    const P = { none: 'Not connected', network: `Network printer at ${esc(c.printer.address)}`, windows: `Windows printer "${esc(c.printer.name)}"`, cups: `Mac or Linux printer "${esc(c.printer.name)}"`, device: esc(c.printer.name) };
    const C = { separate: 'Separate card machine', simulator: 'Practice only', stripe: `Stripe: ${esc(c.card.readerName)}${c.card.live ? '' : ' (test mode, no real money)'}` };
    const ready = safe.filter(x => x.ok).length;
    return `${top('Set up', ready === safe.length ? 'Every safety check is done. Your shop is ready.' : `${ready} of ${safe.length} safety checks done.`, 'setup').replace('</p>', `</p>${progress(ready, safe.length)}`)}
      <section class="panel pictured">${bit('scanner')}<h2>1. Scanner</h2><p>A scanner is a very fast keyboard. It reads the bars, types the number, then usually presses Enter. Plug it in, click the box and scan any product.</p>
        <label>Scan something here<input id="scantest" autocomplete="off" placeholder="Click here, then scan"></label><div id="scanresult" aria-live="polite">${store.get('scanner') ? '<p>This till has already learned its scanner. Scan again if you change it.</p>' : ''}</div></section>
      <section class="panel pictured">${bit('printer')}<h2>2. Receipt printer and cash drawer</h2><p>The drawer’s cable plugs into the back of the receipt printer. When a cash sale finishes, the app tells the printer, and the printer clicks the drawer open. Set up the printer and the drawer follows.</p>
        <p><b>${P[c.printer.mode]}</b>. ${c.printer.mode === 'none' ? 'You can still sell. Staff open the drawer by hand.' : c.agent.online ? 'The print helper is running.' : `<span class="bad">The print helper is not running${c.agent.seenAt ? `. Last seen ${when(c.agent.seenAt)}` : ''}.</span>`}${c.lastJob?.status === 'failed' ? ` <span class="bad">The last print failed: ${esc(c.lastJob.error)}</span>` : ''}</p>
        <div class="notes">${btn('printer', 'Choose printer', {}, 'go')}${btn('agent', 'Get print helper token')}${btn('test', 'Print test page', { what: 'page' })}${btn('test', 'Open drawer, socket 1', { what: 'drawer0' })}${btn('test', 'Open drawer, socket 2', { what: 'drawer1' })}${btn('drawerSet', 'Drawer and receipt options')}</div></section>
      <section class="panel pictured">${bit('card')}<h2>3. Card machine</h2><p>The app sends the amount to the card machine, the customer taps, and the bank says yes or no. This app never sees the card number. With a separate machine from any company, staff type the amount in themselves.</p>
        <p><b>${C[c.card.provider]}</b></p>${btn('cardSet', 'Choose card machine', {}, 'go')}</section>
      <section class="panel pictured">${bit('count')}<h2>4. Shop rules</h2><p>${esc(c.shop.name)}. Alcohol sold ${c.shop.alcoholFrom} to ${c.shop.alcoholTo}. Orders last ${c.stock.coverDays} days. Stock email from ${c.stock.alertHour}:00.</p><div class="notes">${btn('shopSet', 'Shop details and hours')}${btn('stockSet', 'Ordering and emails')}${btn('category', 'Add category')}</div></section>
      <section class="panel pictured">${bit('shield')}<h2>5. Safety check</h2><ul class="safe">${safe.map(x => `<li class="${x.ok ? '' : 'todo-safe'}"><b>${x.ok ? 'Done' : 'To do'}</b><span>${esc(x.text)}${x.ok ? '' : `. ${esc(x.fix)}.`}</span></li>`).join('')}</ul><div class="notes">${btn('twoStep', 'Two-step sign-in', {}, 'go')}${btn('everyoneOut', 'Sign everyone else out')}</div></section>`;
  },
  async mine() {
    const full = S.me.user.auth === 'password', [hours, slips] = await Promise.all([api('/my/hours'), full ? api('/my/payslips') : []]);
    const week = hours.filter(x => x.minutes != null && Date.parse(x.startedAt) > Date.now() - 7 * 864e5).reduce((t, x) => t + x.minutes, 0);
    return `${top('My work', week ? `You have worked ${hm(week)} in the last 7 days.` : 'Your hours and payslips, in one place.', 'mine', `${btn('clock', S.me.clockedIn ? 'Clock out' : 'Clock in', {}, 'go')}${full ? btn('password', 'Change password') + btn('twoStep', 'Two-step sign-in') : ''}`)}
      <section class="panel"><h2>My payslips</h2>${full ? table(['Pay date', 'Period', '#Net pay', ''], slips.map(p => [p.pay_date, `${p.period_from} to ${p.period_to}${p.correction_of ? ' (correction)' : ''}`, gbp(p.net), `<a href="/api/payslips/${p.id}.pdf" download>Download</a>`]), 'Your payslips will appear here.', 'slip') : nothing('Sign in with your password to see your payslips. A PIN is not enough on a shared till.', 'slip')}</section>
      <section class="panel"><h2>My hours</h2>${table(['Started', 'Finished', '#Paid time', 'Status', ''], hours.map(h => [when(h.startedAt), h.endedAt ? when(h.endedAt) : 'Working now', hm(h.minutes), h.paid ? 'On a payslip' : h.query ? 'Query sent' : h.approved ? 'Approved' : 'To be checked', h.endedAt && !h.paid ? btn('query', 'Something wrong?', { id: h.id }, 'plain') : '']), 'Clock in to start recording your hours.', 'hours')}</section>`;
  },
  async log() {
    const l = await api('/logs'), FL = { over_limit: 'Over manual limit', price_changed: 'Old price', no_shift: 'No open shift', synced_by_other: 'Sent by someone else', check_time: 'Check the time', hours: 'Outside licensed hours', age_needed: 'No age check recorded', below_floor: 'Below duty plus VAT', inactive: 'Product withdrawn' };
    const K = { refusal: 'Refused sale', incident: 'Incident', empty_shelf: 'Empty shelf', no_sale: 'No sale', pay_in: 'Cash in', pay_out: 'Cash out', safe_drop: 'Moved to safe' };
    return `${top('Records', 'Every refusal, drawer count and change, kept in order.', 'log', btn('incident', 'Record incident'))}
      ${l.cards.length ? `<section class="panel"><h2>Card payments with no sale</h2><p>Check these on your card machine. The customer may need a refund.</p>${table(['When', '#Amount', 'Status'], l.cards.map(c => [when(c.created_at), gbp(c.amount), c.status]))}</section>` : ''}
      ${l.flagged.length ? `<section class="panel"><h2>Offline sales to check</h2>${table(['When', 'Who', '#Total', 'Why'], l.flagged.map(f => [when(f.created_at), esc(f.name), gbp(f.total), f.flags.split(',').map(x => FL[x] ?? x).join(', ')]))}</section>` : ''}
      <section class="panel"><h2>Refusals, incidents and empty shelves</h2>${table(['When', 'Who', 'Type', 'Detail'], l.entries.map(e => [when(e.at), esc(e.name), K[e.kind], esc(e.detail) + (e.note ? `<br><span class="muted">${esc(e.note)}</span>` : '')]), 'Nothing recorded yet.', 'count')}</section>
      <section class="panel"><h2>Drawer counts</h2>${table(['Closed', 'Who', '#Counted', '#Expected', '#Difference'], l.shifts.map(s => [when(s.closed_at), esc(s.name), gbp(s.counted), gbp(s.expected), s.counted === s.expected ? 'None' : `<span class="bad">${gbp(s.counted - s.expected)}</span>`]), 'No closed shifts in the last 30 days.', 'cash')}</section>
      <section class="panel"><h2>Drawer opened without a sale</h2>${table(['When', 'Who', 'Type', '#Amount', 'Reason'], l.drawer.map(d => [when(d.at), esc(d.name), K[d.kind], d.amount ? gbp(d.amount) : '', esc(d.reason)]), 'None in the last 30 days.', 'till')}</section>
      ${rank(S.me.user) > 2 ? `<section class="panel pictured">${bit('shield')}<h2>Prove nothing was altered</h2><p>Every sale, payslip and change is linked to the one before it. This check finds any that were edited or removed behind the app’s back.</p>${btn('checkRecords', 'Check all records', {}, 'go')} ${btn('searchRecords', 'Search records')}</section>` : ''}
      <section class="panel"><h2>Recent changes</h2>${table(['When', 'Who', 'What'], l.audit.map(a => [when(a.at), esc(a.name ?? 'System'), esc(a.action.replaceAll('_', ' '))]), 'No changes yet.')}</section>`;
  },
};

/* A tap spreads light from the finger; a pointer carries a soft light across the card it is over. */
document.addEventListener('pointerdown', e => { const c = e.target.closest?.('.item,.quick button'); if (!c) return; const b = c.getBoundingClientRect(); S.tapAt = [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; });
document.addEventListener('pointermove', e => { const c = e.pointerType === 'mouse' && !calm.matches && e.target.closest?.('.item,.quick button,.door'); if (!c) return; const b = c.getBoundingClientRect(); c.style.setProperty('--x', `${e.clientX - b.left}px`); c.style.setProperty('--y', `${e.clientY - b.top}px`); });

/* Cards on the home page lean towards the pointer. */
document.addEventListener('pointermove', e => { const d = e.pointerType === 'mouse' && !calm.matches && e.target.closest?.('a.door'); if (!d) return; const b = d.getBoundingClientRect(); d.style.setProperty('--rx', `${((b.top + b.height / 2 - e.clientY) / b.height) * 5}deg`); d.style.setProperty('--ry', `${((e.clientX - b.left - b.width / 2) / b.width) * 5}deg`); });

/* ---------- Actions ---------- */
const productPick = (label = 'Product') => select(label, 'productId', [['', 'Choose'], ...S.products.map(p => [p.id, p.name])]);
const need = (v, m) => { if (!v) throw new Error(m); return Number(v); };
const localTime = t => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

const A = {
  go: d => { const move = () => { S.view = d.view; draw(); scrollTo(0, 0); }; if (document.startViewTransition && !calm.matches) document.startViewTransition(move); else move(); },
  tap: d => { S.tap = Number(d.id); S.find = ''; drawTill(); },
  more_views: async () => { const v = await ask({ title: 'More', ok: null, cancel: 'Close', body: `<div class="stack">${menu().flatMap(g => g[1]).slice(4).map(k => `<button type="button" data-pick="${k}">${VIEWS[k][0]}</button>`).join('')}</div>` }); if (v) A.go({ view: v }); },
  person_menu: async () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const v = await ask({ title: S.me.user.name, ok: null, cancel: 'Close', body: `<div class="stack"><button type="button" data-pick="switch">Switch person</button><button type="button" data-pick="night">${dark ? 'Light mode' : 'Dark mode'}</button><button type="button" data-pick="motion">${document.documentElement.dataset.motion === 'off' ? 'Turn on motion' : 'Turn off motion'}</button><button type="button" data-pick="logout">Sign out</button></div><div class="accents"><span>Colour</span>${[['ember', '#560a2b,#9c1433 40%,#cf3f1b 75%,#ffbf47', 'Ember'], ['orchid', '#6a1bd1,#f06bb5', 'Orchid'], ['graphite', '#111827,#8a97ab', 'Graphite']].map(([k, c, t]) => `<button type="button" data-accent="${k}" aria-label="${t}" aria-pressed="${(document.documentElement.dataset.accent ?? 'ember') === k}" style="--c:linear-gradient(135deg,${c})"></button>`).join('')}</div>`,
      ready: f => { f.querySelector('.accents').onclick = e => { const k = e.target.dataset.accent; if (!k) return; accent(k); store.set('look', k); f.querySelectorAll('[data-accent]').forEach(b => b.setAttribute('aria-pressed', b.dataset.accent === k)); }; } });
    if (v === 'night') { store.set('night', !dark); night(!dark); } else if (v === 'motion') { const on = document.documentElement.dataset.motion === 'off'; store.set('motion', on); motion(on); } else if (v) await A[v]({});
  },
  find: async () => {
    const all = [...Object.entries(VIEWS).filter(([, v]) => v[1](S.me.user)).map(([k, v]) => ({ id: `v:${k}`, text: v[0], side: 'Open' })), ...S.products.map(p => ({ id: `p:${p.id}`, text: p.name, side: `${gbp(p.price)}, ${p.stock} left` }))];
    const v = await ask({ title: 'Find', ok: null, cancel: 'Close', body: '<input name="q" aria-label="Find a product or screen" placeholder="Product or screen" autocomplete="off"><div class="stack finds"></div>',
      ready: f => {
        const q = f.elements.q, see = () => { const w = q.value.toLowerCase().trim(); f.querySelector('.finds').innerHTML = all.filter(x => x.text.toLowerCase().includes(w)).slice(0, 7).map(x => `<button type="button" data-pick="${x.id}"><span>${esc(x.text)}</span><small>${esc(x.side)}</small></button>`).join('') || '<p>Nothing matches.</p>'; };
        q.oninput = see; q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); f.querySelector('.finds button')?.click(); } }; see(); q.focus();
      } });
    if (!v) return; const [kind, id] = v.split(':');
    if (kind === 'v') A.go({ view: id }); else { S.view = 'till'; draw(); add(byId(id)); }
  }, reload: () => show(),
  logout: async () => { if (S.queue.length && !(await ask({ title: 'Sales are waiting to send', ok: 'Sign out anyway', body: '<p>They stay safely on this till and send after the next sign-in.</p>' }))) return; await api('/logout', {}).catch(() => {}); S.me = null; S.basket = []; S.age = S.approver = null; saveBasket(); localStorage.removeItem('cache'); events?.close(); history.replaceState(null, '', location.pathname); draw(); },
  switch: async () => { if (!canChange()) return; await ask({ title: 'Switch person', ok: 'Switch', body: `${select('Who is taking over?', 'userId', S.me.team.map(t => [t.id, t.name]))}${field('Their PIN', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off" required')}`, save: async d => { await api('/switch', { userId: Number(d.userId), pin: d.pin }); await load(); S.view = 'till'; S.lastSales = null; events?.close(); draw(); } }); },
  jump: () => $('.basket').scrollIntoView({ block: 'start' }),
  add: d => { const p = byId(d.id); if (p) add(p); }, manual: () => manual(),
  more: d => { if (canChange()) { S.basket[d.i].qty++; basketChanged(); } },
  less: d => { if (canChange()) { if (--S.basket[d.i].qty < 1) S.basket.splice(d.i, 1); basketChanged(); } },
  clear: () => { if (canChange()) { S.basket = []; S.age = null; basketChanged(); } },
  pay: d => pay(d.how), refuse,
  park: () => { if (!canChange()) return; S.parked.push({ at: Date.now(), lines: S.basket }); store.set('parked', S.parked); S.basket = []; S.age = null; basketChanged(); },
  unpark: async () => { if (S.basket.length) return toast('Finish or park this sale first'); const i = await ask({ title: 'Parked sales', ok: null, body: `<div class="stack">${S.parked.map((p, i) => `<button type="button" data-pick="${i}">${when(p.at)}: ${esc(p.lines.map(l => l.name).slice(0, 3).join(', '))}</button>`).join('')}</div>` }); if (i == null) return; S.basket = S.parked.splice(i, 1)[0].lines; store.set('parked', S.parked); S.age = null; basketChanged(); },
  startShift, endShift: async () => {
    if (S.queue.length) return toast('Wait until the saved sales have been sent, then count the drawer');
    const r = await ask({ title: 'End shift', ok: 'Finish count', body: `<p>Count everything in the drawer, including the starting cash. You will see the expected amount afterwards.</p>${money('Cash counted', 'counted', null, 'required')}`, save: d => api('/shift/close', { counted: pence(d.counted) }) });
    if (!r) return; S.me.shift = null; drawTill();
    await ask({ title: r.difference ? `${gbp(Math.abs(r.difference))} ${r.difference > 0 ? 'over' : 'short'}` : 'The drawer matches', body: `<p>Counted ${gbp(r.counted)}. Expected ${gbp(r.expected)}.</p>`, ok: 'Done', cancel: null });
  },
  drawer: async () => { if (!S.me.shift && !(await startShift())) return; await ask({ title: 'Open drawer without a sale', ok: 'Open drawer', body: `${choices('What for?', 'kind', [['no_sale', 'Give change'], ['safe_drop', 'Move cash to safe'], ['pay_out', 'Take cash out'], ['pay_in', 'Put cash in']])}${money('Amount, if cash moves', 'amount', null)}${field('Reason', 'reason', '', 'required maxlength="200"')}`, save: async d => { const r = await api('/drawer', { kind: d.kind, reason: d.reason, amount: d.kind === 'no_sale' ? 0 : pence(d.amount) }); toast(r.printer ? 'Drawer opening recorded' : 'Recorded. Open the drawer by hand.'); watchPrint(r.printJob, true); } }); },
  recent: async () => {
    const list = await api('/sales'), id = await ask({ title: 'Recent sales', ok: null, cancel: 'Close', body: `<div class="stack">${list.slice(0, 25).map(s => `<button type="button" data-pick="${s.id}">${when(s.created_at)}, ${s.kind === 'refund' ? 'refund ' : ''}${gbp(s.total)}, ${esc(s.seller)}</button>`).join('') || '<p>No sales yet.</p>'}</div>` });
    if (!id) return; const r = await api('/sales/' + id), can = r.sale.kind === 'sale' && r.lines.some(l => l.refundable > 0), refundId = uuid(), linked = r.payments.some(p => p.method === 'card');
    await ask({ title: `${r.sale.kind === 'refund' ? 'Refund' : 'Sale'} ${id.slice(0, 8)}`, ok: can ? 'Refund' : null, cancel: 'Close',
      body: `${S.me.shop.printer ? '<button type="button" data-print>Print receipt</button>' : ''}${table(['Item', '#Qty', '#Total', ...(can ? ['Refund'] : [])], r.lines.map(l => [esc(l.name), l.qty, gbp(l.line_total), ...(can ? [`<input type="number" name="l${l.id}" aria-label="How many ${esc(l.name)} to refund" min="0" max="${l.refundable}" value="0">`] : [])]))}
        ${can ? `${select('Give money back by', 'method', [...(linked ? [['card', 'Back to their card']] : []), ['cash', 'Cash'], ['card_unlinked', 'Separate card machine']])}${check('Put it back in stock', 'restock', true)}${field('Reason', 'reason', '', 'required')}${select('Approved by', 'userId', S.me.team.filter(t => t.role !== 'staff').map(t => [t.id, t.name]))}${field('Their PIN', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off" required')}` : ''}`,
      save: async d => { const lines = r.lines.map(l => ({ lineId: l.id, qty: Number(d['l' + l.id]) })).filter(l => l.qty); if (!lines.length) throw new Error('Choose how many to refund'); const x = await api('/refunds', { id: refundId, saleId: id, lines, method: d.method, restock: !!d.restock, reason: d.reason, approver: { userId: Number(d.userId), pin: d.pin } }); toast(`Refund ${gbp(-x.total)}${{ cash: ' in cash', card: ' sent back to their card', card_unlinked: ' on the card machine now' }[d.method]}`); },
      ready: f => { const b = f.querySelector('[data-print]'); if (b) b.onclick = async () => { try { watchPrint((await api(`/sales/${id}/print`, {})).printJob); toast('Printing receipt'); } catch (e) { toast(e.message); } }; } });
  },
  queue: async () => { await ask({ title: 'Sales waiting to send', ok: 'Send now', cancel: 'Close', body: table(['When', '#Paid', 'Status'], S.queue.map(q => [when(q.createdAt), gbp(q.payments.reduce((t, p) => t + p.amount, 0)), q.error ? `<span class="bad">${esc(q.error)}</span>` : 'Waiting'])), save: sync }); },
  camera: async () => {
    let stream, stop = false;
    const r = await ask({ title: 'Point at the barcode', ok: null, body: '<video playsinline muted style="width:100%"></video>', ready: async f => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); const v = f.querySelector('video'); v.srcObject = stream; await v.play();
        const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'qr_code', 'data_matrix'] });
        while (!stop && $('#dlg').open) { const [b] = await det.detect(v).catch(() => []); if (b) { stop = b.rawValue; $('#dlg').close(); } await new Promise(x => setTimeout(x, 150)); }
      } catch { f.querySelector('.err').textContent = 'The camera is not available. Type the number under the barcode.'; }
      stream?.getTracks().forEach(t => t.stop());
    } }); void r; stream?.getTracks().forEach(t => t.stop()); if (stop) scan(stop); else stop = true;
  },

  printer: async () => {
    const p = S.data.printer;
    await ask({ title: 'Receipt printer', body: `${choices('How is it connected?', 'mode', [['network', 'Network cable or Wi-Fi'], ['windows', 'USB on Windows'], ['cups', 'USB on Mac or Linux'], ['device', 'Linux device'], ['none', 'No printer']])}
      <div data-for="network"><p>Hold the printer’s feed button while switching it on. It prints a page showing its IP address.</p>${field('Printer address', 'address', p.address, 'placeholder="192.168.1.50" inputmode="decimal"')}</div>
      <div data-for="windows cups device"><p data-for="windows">In Windows, open the printer’s properties, choose Sharing and give it a short name such as POS.</p>${field('Printer name', 'name', p.name)}</div>
      <div class="row">${select('Paper', 'width', [[42, 'Wide, 80 mm'], [48, 'Wide, small text'], [32, 'Narrow, 58 mm']], p.width)}${select('£ sign, from the test page', 'pound', [['cp858', 'A'], ['cp437', 'B'], ['cp1252', 'C']], p.pound)}</div>${check('Printer cuts the paper', 'cut', p.cut)}`,
      ready: f => { const see = () => { const m = f.elements.mode.value; f.querySelectorAll('[data-for]').forEach(x => (x.hidden = !x.dataset.for.split(' ').includes(m))); }; f.querySelector(`[value=${p.mode}]`).checked = true; f.addEventListener('change', see); see(); },
      save: async d => { await api('/settings', { key: 'printer', value: { mode: d.mode, address: d.address, name: d.name, port: p.port, width: Number(d.width), pound: d.pound, cut: !!d.cut } }); S.me = await api('/me'); toast('Printer saved'); show(); } });
  },
  test: async d => {
    const { job } = await api('/settings/test', { what: d.what }); toast('Sent to the printer');
    await new Promise(x => setTimeout(x, 2500)); const j = await api('/print/' + job);
    if (j.status === 'printed' && d.what !== 'page') { const pin = d.what === 'drawer1' ? 1 : 0; if (await ask({ title: 'Did the drawer open?', ok: 'Yes, use this socket', cancel: 'No', body: '<p>If not, try the other socket. If neither works, check the drawer is unlocked and its cable is in the printer’s drawer port, not a phone or network socket.</p>' })) { await api('/settings', { key: 'drawer', value: { ...S.data.drawer, pin } }); toast('Drawer saved'); } }
    else if (j.status !== 'printed') toast(j.error ? `It did not work: ${j.error}` : 'The print helper has not collected it. Check it is running.');
    show();
  },
  agent: async () => {
    const r = await ask({ title: 'Print helper', ok: 'Make a new token', body: `<p>The print helper is a small program on the computer beside the printer. A new token replaces the old one.</p>${field('Your password', 'password', '', 'type="password" autocomplete="current-password" required')}`, save: d => api('/settings/agent', d) });
    if (r) await ask({ title: 'Start the print helper', ok: 'Done', cancel: null, body: `<p>On that computer, open the project folder and run the command for its system. The token is shown only once.</p><label>Mac or Linux<textarea readonly rows="3">SERVER_URL=${esc(location.origin)} AGENT_TOKEN=${esc(r.token)} npm run agent</textarea></label><label>Windows PowerShell<textarea readonly rows="4">$env:SERVER_URL="${esc(location.origin)}"; $env:AGENT_TOKEN="${esc(r.token)}"; npm run agent</textarea></label>` });
  },
  drawerSet: async () => { const { drawer: w, receipt: c } = S.data; await ask({ title: 'Drawer and receipts', body: `${check('Also open the drawer for card sales', 'openOnCard', w.openOnCard)}<p class="muted">Most shops leave this off, so the drawer opens less often.</p>${select('Drawer signal', 'pulse', [[50, 'Normal'], [100, 'Longer, if it does not always open'], [200, 'Longest']], w.pulse)}${select('Receipts', 'print', [['always', 'Print every time'], ['ask', 'Only when asked, from Recent sales']], c.print)}${field('Top line', 'header', c.header, 'maxlength="160"')}${field('Bottom line', 'footer', c.footer, 'maxlength="160"')}`, save: async d => { await api('/settings', { key: 'drawer', value: { openOnCard: !!d.openOnCard, pin: w.pin, pulse: Number(d.pulse) } }); await api('/settings', { key: 'receipt', value: { print: d.print, header: d.header, footer: d.footer } }); toast('Saved'); show(); } }); },
  cardSet: async () => {
    const c = S.data; let readers = null, kept = {};
    for (;;) {
      const r = await ask({ title: readers ? 'Which card machine?' : 'Card machine', ok: readers ? 'Use this machine' : 'Continue', body: readers ? (readers.length ? choices('Found on your Stripe account', 'readerId', readers.map(x => [x.id, `${x.name}${x.online ? '' : ' (switched off)'}`])) : '<p>No card machines are on this Stripe account yet. Add one in Stripe under Terminal, then come back.</p>')
        : `${choices('What will you use?', 'provider', [['separate', 'Any separate machine'], ['stripe', 'Stripe, linked'], ['simulator', 'Practice only']])}<div data-stripe hidden><p>In Stripe, make a restricted key with write access to PaymentIntents, Refunds and Terminal. It is stored encrypted and never shown again.</p>${field(c.stripeKey ? `New Stripe key (saved: ${esc(c.stripeKey)})` : 'Stripe key', 'key', '', 'type="password" autocomplete="off"')}</div>${field('Your password', 'password', '', 'type="password" autocomplete="current-password" required')}`,
        ready: f => { if (readers) return; f.querySelector(`[value=${c.card.provider}]`).checked = true; const see = () => (f.querySelector('[data-stripe]').hidden = f.elements.provider.value !== 'stripe'); f.addEventListener('change', see); see(); },
        save: async d => { if (readers && !readers.length) return { ok: true, none: true }; kept = { ...kept, ...d }; return api('/settings/card', kept); } });
      if (!r) return; if (r.chooseReader) { readers = r.chooseReader; continue; }
      if (!r.none) { S.me = await api('/me'); toast('Card machine saved'); } return draw();
    }
  },
  shopSet: async () => { const s = S.data.shop; await ask({ title: 'Shop details', body: `${field('Shop name', 'name', s.name, 'required')}${field('VAT number (optional)', 'vatNumber', s.vatNumber)}<p>Copy the alcohol hours from your premises licence.</p><div class="row">${field('Alcohol from', 'alcoholFrom', s.alcoholFrom, 'type="time" required')}${field('Alcohol until', 'alcoholTo', s.alcoholTo, 'type="time" required')}</div>`, save: async d => { await api('/settings', { key: 'shop', value: d }); S.me = await api('/me'); toast('Saved'); draw(); } }); },
  stockSet: async () => { const s = S.data.stock; await ask({ title: 'Ordering and emails', body: `${field('Days each order should last', 'coverDays', s.coverDays, 'type="number" min="1" max="60" required')}${field('Send stock and daily emails from (hour, 0 to 23)', 'alertHour', s.alertHour, 'type="number" min="0" max="23" required')}${check('Email owners a summary of yesterday', 'summary', S.data.daily.summary)}`, save: async d => { await api('/settings', { key: 'stock', value: { coverDays: Number(d.coverDays), alertHour: Number(d.alertHour) } }); await api('/settings', { key: 'daily', value: { summary: !!d.summary } }); toast('Saved'); show(); } }); },
  category: () => ask({ title: 'Add category', body: `${field('Name', 'name', '', 'required maxlength="40"')}${select('VAT', 'vatRate', [[20, '20%'], [5, '5%'], [0, 'No VAT']], 20)}${select('Age check', 'rule', [['none', 'None'], ['alcohol', 'Alcohol, 18+'], ['tobacco', 'Tobacco, born before 2009'], ['nicotine', 'Vapes and nicotine, 18+']], 'none')}`, save: async d => { await api('/categories', { name: d.name, rule: d.rule, vatRate: Number(d.vatRate) }); S.me = await api('/me'); toast('Category added'); } }),
  everyoneOut: async () => { if (await ask({ title: 'Sign everyone else out?', ok: 'Sign them out', body: '<p>Use this if a phone or tablet is lost. Everyone, including the tills, must sign in again. Unsent offline sales stay on their till.</p>' })) { const r = await api('/sign-out-everyone', {}); toast(`${r.count} signed out`); } },
  twoStep: async () => {
    const pw = field('Your password', 'password', '', 'type="password" autocomplete="current-password" required'); let kept;
    const a = await ask({ title: 'Two-step sign-in', ok: 'Turn on', body: `<p>After your password, you also enter a code from an authenticator app on your phone. A stolen password is then not enough.</p>${pw}<button type="button" data-pick="off">It is on and I want to turn it off</button>`, save: async d => { kept = d.password; return api('/two-step', { step: 'start', password: kept }); } });
    if (!a) return;
    if (a === 'off') return ask({ title: 'Turn off two-step sign-in', ok: 'Turn off', body: pw + field('Code from the app', 'code', '', 'inputmode="numeric" required'), save: async d => { await api('/two-step', { step: 'off', ...d }); toast('Two-step sign-in is off'); } });
    const done = await ask({ title: 'Add this to your authenticator app', ok: 'Confirm', body: `<p>On your phone, <a href="${esc(a.link)}">open the authenticator app</a>. On a computer, choose "enter a setup key" in the app and type this:</p><p class="key">${a.secret.match(/.{4}/g).join(' ')}</p>${field('The 6-digit code it shows', 'code', '', 'inputmode="numeric" autocomplete="one-time-code" required')}`, save: d => api('/two-step', { step: 'confirm', password: kept, code: d.code }) });
    if (done) { await ask({ title: 'Save these recovery codes', ok: 'I have saved them', cancel: null, body: `<p>Each one works once if you lose your phone. They are not shown again.</p><p class="key">${done.codes.join('<br>')}</p>` }); if (S.view === 'setup') show(); }
  },
  checkRecords: async () => {
    const r = await ask({ title: 'Check all records', ok: 'Check now', body: field('Seal from an old daily email (optional)', 'seal', ''), save: d => api('/records/check', d) }); if (!r) return;
    const bad = !r.ok || r.sealOk === false;
    await ask({ title: bad ? 'Something was altered' : 'Nothing was altered', ok: 'Close', cancel: null, body: `<p>Checked ${r.checked} records and ${r.sales} sales.</p>${r.sealOk === false ? '<p class="bad">That seal does not match. Records may have been removed since that email, or the seal was mistyped.</p>' : r.sealOk ? '<p>Your old seal matches.</p>' : ''}${r.problems.map(p => `<p class="bad">${esc(p)}</p>`).join('')}<p>Today’s seal, to keep somewhere safe:</p><p class="key">${esc(r.seal)}</p>` });
  },
  searchRecords: async () => {
    let q = { from: daysAgo(7), to: today(), action: '', userId: '' };
    for (;;) {
      const r = await api('/audit?' + new URLSearchParams(q));
      const next = await ask({ title: 'Search records', ok: 'Search', cancel: 'Close', body: `<div class="row">${field('From', 'from', q.from, 'type="date" required')}${field('To', 'to', q.to, 'type="date" required')}</div><div class="row">${select('What', 'action', [['', 'Everything'], ...r.actions.map(a => [a, a.replaceAll('_', ' ')])], q.action)}${select('Who', 'userId', [['', 'Anyone'], ...S.me.team.map(t => [t.id, t.name])], q.userId)}</div><a href="/api/audit?${esc(new URLSearchParams({ ...q, format: 'csv' }))}" download>Download these records (CSV)</a>${table(['When', 'Who', 'What', 'Detail'], r.rows.map(x => [when(x.at), esc(x.name ?? 'Not signed in'), esc(x.action.replaceAll('_', ' ')), `<span class="detail">${esc(x.detail ?? '')}</span>`]), 'Nothing matches.')}` });
      if (!next) return; q = next;
    }
  },

  product: async d => {
    const p = byId(d.id) ?? {};
    await ask({ title: p.id ? 'Edit product' : 'Add product', body: `${field('Name', 'name', p.name, 'required maxlength="80"')}<div class="row">${select('Category', 'categoryId', S.me.categories.map(c => [c.id, c.name]), p.categoryId)}${select('Supplier', 'supplierId', [['', 'None'], ...S.me.suppliers.map(s => [s.id, s.name])], p.supplierId)}</div>
      <div class="row">${money('Selling price, with VAT', 'price', p.price, 'required')}${money('Cost, before VAT', 'cost', p.cost ?? 0, 'required')}</div><div class="row">${field('Offer: how many', 'offerQty', p.offerQty ?? '', 'type="number" min="2"')}${money('Offer price', 'offerPrice', p.offerPrice)}</div>
      <div class="row">${field('Sold to you in cases of', 'caseSize', p.caseSize ?? 1, 'type="number" min="1" required')}${field('Spare stock to keep', 'safety', p.safety ?? 0, 'type="number" min="0" required')}</div><div class="row">${money('Duty plus VAT floor (alcohol)', 'floor', p.floor ?? 0)}${p.id ? '' : field('In stock now', 'openingStock', 0, 'type="number" min="0"')}</div>
      ${field('Barcodes, separated by spaces', 'codes', (p.codes ?? []).join(' '))}${check('Show as a quick item on the till', 'quick', p.quick)}${check('Alert straight away when low', 'keyItem', p.keyItem)}${p.id ? check('Still on sale', 'active', true) : ''}`,
      save: async f => { await api('/products', { id: p.id, name: f.name, categoryId: Number(f.categoryId), supplierId: Number(f.supplierId) || null, price: pence(f.price, 'Price'), cost: pence(f.cost, 'Cost'), floor: pence(f.floor || '0'), offerQty: Number(f.offerQty) || null, offerPrice: f.offerQty ? pence(f.offerPrice, 'Offer price') : null, caseSize: Number(f.caseSize), safety: Number(f.safety), openingStock: Number(f.openingStock ?? 0), codes: f.codes.split(/\s+/).filter(Boolean), quick: !!f.quick, keyItem: !!f.keyItem, active: p.id ? !!f.active : true }); toast('Product saved'); show(); } });
  },
  supplier: () => ask({ title: 'Add supplier', body: `${field('Name', 'name', '', 'required')}${field('Email (optional)', 'email', '', 'type="email"')}${field('Days from order to delivery', 'leadDays', 2, 'type="number" min="0" max="60" required')}`, save: async d => { await api('/suppliers', { ...d, leadDays: Number(d.leadDays) }); S.me = await api('/me'); toast('Supplier saved'); } }),
  receive: async () => {
    const lines = [], manager = rank(S.me.user) > 1; let again = true, ref = '';
    while (again) {
      again = await ask({ title: 'Book in delivery', ok: 'Add to delivery', cancel: lines.length ? 'Cancel delivery' : 'Cancel', body: `${lines.length ? `${table(['Added', '#Quantity'], lines.map(l => [esc(byId(l.productId).name), l.qty]))}<button type="button" class="go" data-pick="done">Finish delivery</button>` : ''}${productPick()}<div class="row">${field('How many single items', 'qty', '', 'type="number" min="1" required')}${field('Use-by date (optional)', 'expiresOn', '', 'type="date"')}</div><div class="row">${manager ? money('Cost each, before VAT', 'cost', null) : ''}${field('Invoice number (optional)', 'reference', ref)}</div>`,
        save: async d => { lines.push({ productId: need(d.productId, 'Choose a product'), qty: Number(d.qty), cost: d.cost ? pence(d.cost, 'Cost') : null, expiresOn: d.expiresOn || null }); ref = d.reference; } });
      if (again === 'done') break; if (!again) return;
    }
    const r = await api('/stock/receive', { lines, reference: ref }); toast('Delivery booked in'); show();
    if (manager && r.warnings.length) await ask({ title: 'Some costs went up', ok: 'Got it', cancel: null, body: table(['Product', '#Margin was', '#Now', '#Price to keep it'], r.warnings.map(w => [esc(w.product), w.marginBefore + '%', w.marginNow + '%', w.suggestedPrice ? `${gbp(w.price)} to ${gbp(w.suggestedPrice)}` : ''])) });
  },
  adjust: () => ask({ title: 'Count or write off', body: `${productPick()}${choices('What happened?', 'reason', [['count', 'I counted it'], ['breakage', 'Broken'], ['expired', 'Out of date'], ['theft', 'Stolen'], ['own_use', 'Used in shop'], ['return_to_supplier', 'Sent back']])}${field('How many? For a count, enter the number on the shelf', 'qty', '', 'type="number" min="0" required')}${field('Note (optional)', 'note')}`, save: async d => { const r = await api('/stock/adjust', { productId: need(d.productId, 'Choose a product'), reason: d.reason, qty: Number(d.qty), note: d.note }); toast(`Stock is now ${r.stock}`); show(); } }),
  empty: () => ask({ title: 'Shelf is empty', ok: 'Tell the owner', body: field('What has run out?', 'detail', '', 'required maxlength="200"'), save: async d => { await api('/log', { kind: 'empty_shelf', detail: d.detail }); toast('Recorded for the owner'); } }),
  incident: () => ask({ title: 'Record incident', body: `<p>If anyone is in danger, call 999 first.</p>${choices('Type', 'detail', [['Theft', 'Theft'], ['Threat or abuse', 'Threat or abuse'], ['Violence', 'Violence'], ['Accident', 'Accident'], ['Other', 'Other']])}<label>What happened?<textarea name="note" rows="4" maxlength="500" required></textarea></label>`, save: async d => { await api('/log', { kind: 'incident', ...d }); toast('Incident recorded'); show(); } }),
  clearBatch: async d => { await api('/stock/expiring', { id: Number(d.id) }); show(); },
  copyOrder: async () => { const g = await api('/stock/order'); await navigator.clipboard.writeText(Object.entries(g).map(([s, i]) => `${s}\n${i.filter(x => x.suggest).map(x => `${x.name}: ${x.cases} x case of ${x.caseSize}`).join('\n')}`).join('\n\n')); toast('Order list copied'); },
  match: async d => { const l = S.data.find(x => x.id === Number(d.id)); await ask({ title: `Match "${l.name}"`, ok: 'Match', body: `<p>Sold for ${gbp(l.unit_price)}. If it is a new product, add it in Stock first.</p>${productPick('Which product was it?')}`, save: async f => { const r = await api('/manual', { lineId: l.id, productId: need(f.productId, 'Choose a product') }); await refreshProducts(); toast(r.learned ? 'Matched. The till now knows this barcode.' : 'Matched'); show(); } }); },

  person: async d => {
    const u = S.data.staff.find(x => x.id === Number(d.id)) ?? {};
    await ask({ title: u.id ? u.name : 'Add person', body: `<div class="row">${field('Name', 'name', u.name, 'required')}${field('Email', 'email', u.email, 'type="email" required')}</div><div class="row">${select('Role', 'role', [['staff', 'Staff'], ['manager', 'Manager'], ['owner', 'Owner']], u.role)}${money('Manual sale limit', 'manualLimit', u.manualLimit ?? 2500, 'required')}</div>
      <div class="row">${select('Paid', 'payType', [['hourly', 'By the hour'], ['salaried', 'Yearly salary']], u.payType)}${money('Hourly rate or yearly salary', 'payRate', u.payRate ?? 0, 'required')}</div>${select('Minimum wage group', 'wageBand', [['21+', '21 or over'], ['18-20', '18 to 20'], ['under18', 'Under 18'], ['apprentice', 'Apprentice']], u.wageBand)}
      <div class="row">${field(u.id ? 'New password (optional)' : 'Password, 10+ characters', 'password', '', `type="password" autocomplete="new-password" ${u.id ? '' : 'required'}`)}${field(u.id ? 'New till PIN (optional)' : 'Till PIN, 4 to 8 digits', 'pin', '', `type="password" inputmode="numeric" autocomplete="off" ${u.id ? '' : 'required'}`)}</div>${choices2('This employee can', [['sell', 'Use the till'], ['drawer', 'Open the drawer without a sale'], ['deliver', 'Book in deliveries'], ['adjust', 'Count and write off stock']].map(([k, t]) => [k, t, u.perms?.[k] ?? true]))}<p class="muted">Managers and owners can always do these. Only owners see staff pay and settings.</p>${check('Can also see sales and profit', 'canReports', u.canReports)}${check('Gets stock alerts by email', 'stockAlerts', u.stockAlerts ?? true)}${u.id ? check('Works here', 'active', u.active) : ''}`,
      save: async f => { await api('/staff', { ...f, id: u.id, manualLimit: pence(f.manualLimit, 'Limit'), payRate: pence(f.payRate, 'Pay'), canReports: !!f.canReports, stockAlerts: !!f.stockAlerts, active: u.id ? !!f.active : true, perms: { sell: !!f.p_sell, drawer: !!f.p_drawer, deliver: !!f.p_deliver, adjust: !!f.p_adjust }, password: f.password || undefined, pin: f.pin || undefined }); toast('Saved'); show(); } });
  },
  hours: async d => { const h = S.data.hours.find(x => x.id === Number(d.id)); await ask({ title: `${h.name}'s hours`, ok: 'Approve hours', body: `${h.query ? `<p class="bad">They asked: ${esc(h.query)}</p>` : ''}${field('Started', 'startedAt', localTime(h.startedAt), 'type="datetime-local" required')}${field('Finished', 'endedAt', localTime(h.endedAt), 'type="datetime-local" required')}${field('Unpaid break, minutes', 'breakMinutes', h.breakMinutes, 'type="number" min="0" required')}`, save: async f => { await api('/hours', { id: h.id, startedAt: new Date(f.startedAt).toISOString(), endedAt: new Date(f.endedAt).toISOString(), breakMinutes: Number(f.breakMinutes), approve: true }); toast('Hours approved'); show(); } }); },
  draft: async () => { const p = await ask({ title: 'Prepare payslip', ok: 'Work out gross pay', body: `<p>Uses approved hours that have not been paid yet.</p>${select('Employee', 'userId', S.data.staff.filter(u => u.payRate).map(u => [u.id, u.name]))}<div class="row">${field('From', 'from', daysAgo(27), 'type="date" required')}${field('To', 'to', today(), 'type="date" required')}</div>${field('Pay date', 'payDate', today(), 'type="date" required')}`, save: f => api('/payslips/draft', { ...f, userId: Number(f.userId) }) }); if (p) { S.data.slips.unshift(p); await A.slip({ id: p.id }); show(); } },
  slip: async d => {
    const p = S.data.slips.find(x => x.id === Number(d.id)), fix = !!p.correction_of;
    const r = await ask({ title: `${fix ? 'Correction' : 'Payslip'} for ${p.name}`, ok: 'Issue payslip', body: `<p>${fix ? 'Enter only the difference. ' : p.minutes ? `${hm(p.minutes)} approved. ` : ''}Copy tax, National Insurance and pension from your payroll software. This app does not work them out.</p>${p.belowMinimum ? '<p class="bad">This is below the minimum wage for the hours worked.</p>' : ''}
      ${money('Gross pay', 'gross', p.gross, 'required')}<div class="row">${money('Income tax', 'tax', p.tax, 'required')}${money('National Insurance', 'ni', p.ni, 'required')}</div><div class="row">${money('Pension', 'pension', p.pension, 'required')}${money('Other deductions', 'other', p.other_deductions, 'required')}</div>${field('What the other deduction is for', 'otherNote', p.other_note ?? '')}${check('These figures match my payroll software', 'ok', false)}<div class="notes"><button name="later" value="1">Save as draft</button><button type="button" class="stop" data-pick="discard">Discard draft</button></div>`,
      save: async f => { const s = fix; await api('/payslips/edit', { id: p.id, gross: pence(f.gross, 'Gross pay', s), tax: pence(f.tax, 'Tax', true), ni: pence(f.ni, 'National Insurance', s), pension: pence(f.pension, 'Pension', s), other: pence(f.other, 'Other deductions', s), otherNote: f.otherNote }); if (f.later) return void toast('Draft saved'); await api('/payslips/issue', { id: p.id, figuresChecked: !!f.ok }); toast('Payslip issued. They will get an email.'); } });
    if (r === 'discard') { await api('/payslips/discard', { id: p.id }); toast('Draft discarded'); }
    show();
  },
  sent: async d => { if (await ask({ title: 'Have you sent the wages?', ok: 'Yes, tell them', body: '<p>This emails the employee. It does not move any money.</p>' })) { await api('/payslips/sent', { id: Number(d.id) }); toast('They will get an email'); show(); } },
  correct: async d => { const p = await ask({ title: 'Correct a payslip', ok: 'Continue', body: `<p>The original stays as it is. This adds a separate correction.</p>${field('What was wrong?', 'note', '', 'required maxlength="200"')}`, save: f => api('/payslips/correct', { id: Number(d.id), note: f.note }) }); if (p) { S.data.slips.unshift(p); await A.slip({ id: p.id }); } },
  clock: async () => { const out = S.me.clockedIn, r = out ? await ask({ title: 'Clock out', ok: 'Clock out', body: field('Unpaid break, minutes', 'breakMinutes', 0, 'type="number" min="0" required'), save: d => api('/clock', { breakMinutes: Number(d.breakMinutes) }) }) : await api('/clock', {}); if (r) { S.me.clockedIn = !out; toast(out ? 'Clocked out' : 'Clocked in'); show(); } },
  query: async d => { await ask({ title: 'What is wrong with these hours?', ok: 'Send', body: field('Message to the owner', 'query', '', 'required maxlength="200"'), save: async f => { await api('/my/hours/query', { id: Number(d.id), query: f.query }); toast('Sent to the owner'); show(); } }); },
  password: () => ask({ title: 'Change password', body: `${field('Current password', 'current', '', 'type="password" autocomplete="current-password" required')}${field('New password, 10+ characters', 'next', '', 'type="password" autocomplete="new-password" required')}`, save: async d => { await api('/password', d); S.me = null; draw(); toast('Password changed. Sign in again.'); } }),
};
document.addEventListener('click', async e => {
  const b = e.target.closest('#app [data-act]'); if (!b) return;
  try { await A[b.dataset.act](b.dataset); } catch (x) { toast(x.message); }
});
/* Scanner test: watch what the scanner types and how fast, then remember it on this till. */
let burst = [], burstTimer;
document.addEventListener('keydown', e => {
  if (e.target.id !== 'scantest') return;
  if (e.key === 'Tab' && burst.length < 6) return;
  if (e.key === 'Enter' || e.key === 'Tab') e.preventDefault();
  if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Tab') burst.push([e.key, e.timeStamp]);
  clearTimeout(burstTimer); burstTimer = setTimeout(learnScanner, 400);
});
function learnScanner() {
  const keys = burst; burst = []; const box = $('#scantest'), out = $('#scanresult'); if (!box) return; box.value = '';
  const lastKey = keys.at(-1)?.[0], end = ['Enter', 'Tab'].includes(lastKey) ? lastKey : 'none', raw = keys.filter(k => k[0].length === 1).map(k => k[0]).join('');
  const gaps = keys.slice(1).map((k, i) => k[1] - keys[i][1]), avg = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
  if (raw.length < 6 || avg > 60) return void (out.innerHTML = '<p class="bad">That looked like typing, not a scan. If you did scan, hold the scanner steady about a hand’s width away and try again.</p>');
  const found = normaliseScan(raw), digits = raw.match(/\d{8,14}$/)?.[0], prefix = /^\d+$/.test(raw) || found !== raw ? '' : digits && validBarcode(digits) && raw.length - digits.length <= 3 ? raw.slice(0, -digits.length) : '';
  const code = prefix ? digits : found; Object.assign(SC, { prefix, end, gap: Math.max(50, Math.min(150, Math.ceil(Math.max(...gaps) * 2))) }); store.set('scanner', SC);
  const p = S.products.find(x => x.codes.some(c => barcodeForms(code).includes(c)));
  out.innerHTML = `<p><b>Your scanner works.</b> It read ${esc(code)}${p ? `, which is ${esc(p.name)}` : validBarcode(code) ? '. That product is not on the system yet' : '. That is not a standard product barcode, so check a can or bottle too'}.</p><p>${end === 'none' ? 'It does not press a key at the end, so the till will wait a moment after each scan.' : `It presses ${end} at the end.`}${prefix ? ` It adds "${esc(prefix)}" at the front, which the till will ignore.` : ''} Saved on this till.</p>`;
}
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.me && !$('#dlg').open) { e.preventDefault(); A.find(); } });
document.addEventListener('submit', e => { if (e.target.id === 'rep') { e.preventDefault(); S.report = Object.fromEntries(new FormData(e.target)); show(); } });

/* ---------- Live updates ---------- */
let events, soon;
function listen() {
  events?.close(); if (!S.me?.user.reports) return;
  events = new EventSource('/api/events');
  events.onmessage = () => { clearTimeout(soon); soon = setTimeout(() => { if (S.view === 'dashboard' && !$('#dlg').open) show(); }, 400); };
}
setInterval(() => { if (S.me && (!S.online || S.queue.length)) api('/me').then(sync).catch(() => {}); }, 10000);
setInterval(() => { if (S.me && S.online && S.view === 'till') refreshProducts().then(() => { if (S.view === 'till' && !$('#dlg').open && !S.find) { $('.shelf').innerHTML = shelfHtml(); pour(); } }).catch(() => {}); }, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

await load(); if (S.me) S.view = firstView();
draw(); listen(); sync();
