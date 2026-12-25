// Screens beyond the till: orders, moves and offers, the rota, several shops, privacy, sign-in security, connections to other systems, and the customer screen.
import { $, S, api, ask, esc, gbp, pence, when, field, money, select, check, choices, choices2, table, nothing, btn, top, many, toast, byId, today, daysAgo, rank, productPick, need, download, passwordBox, store, NAME } from './ui.js';
import { bit, scene } from './art.js';

/** Move a YYYY-MM-DD date by some days. */
const shift = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
/** The Monday of the week a date is in. */
const mondayOf = date => shift(date, -((new Date(date).getUTCDay() + 6) % 7));
/** A date in words, such as Mon 5 Jan. */
const day = d => new Date(`${d}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
/** The time at the shop, such as 09:00. */
const clockAt = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: S.me.shop.timezone });
/** The date at the shop. */
const dateAt = t => new Intl.DateTimeFormat('en-CA', { timeZone: S.me.shop.timezone }).format(new Date(t));
/** Words shown for codes. */
const WORDS = { draft: 'Not sent', sent: 'Sent', part: 'Part arrived', received: 'Arrived', cancelled: 'Cancelled', returned: 'Taken back', asked: 'Waiting', approved: 'Approved', declined: 'Declined', access: 'Copy of data', erase: 'Delete data', correct: 'Fix data', object: 'Stop using data', complaint: 'Complaint', breach: 'Data breach', england: 'England', wales: 'Wales', scotland: 'Scotland', northern_ireland: 'Northern Ireland' };
/** A status in words. */
const word = k => esc(WORDS[k] ?? String(k).replaceAll('_', ' '));

/** Read a spreadsheet file, including cells with commas, quotes and line breaks inside them. */
export function readCsv(text) {
  const rows = [[]]; let cell = '', quoted = false; const s = text.replace(/^\ufeff/, ''), first = s.split('\n', 1)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === sep) { rows.at(-1).push(cell.trim()); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.trim()); cell = ''; rows.push([]); } else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell.trim()); return rows.filter(r => r.some(Boolean));
}
/** Pick several products and how many of each, one at a time. `check` may refuse a line. */
async function pickLines(title, { ok = 'Add', finish = 'Finish', start = [], help = '' } = {}) {
  const lines = [...start];
  for (;;) {
    const r = await ask({ title, ok, body: `${help}${lines.length ? `${table(['Product', '#How many'], lines.map(l => [esc(byId(l.productId)?.name), l.qty]))}<button type="button" class="go" data-pick="done">${finish}</button>` : ''}${productPick()}${field('How many', 'qty', '', 'type="number" min="1" required')}`,
      save: async d => { const productId = need(d.productId, 'Choose a product'), have = lines.find(l => l.productId === productId); if (have) have.qty = Number(d.qty); else lines.push({ productId, qty: Number(d.qty) }); } });
    if (r === 'done') return lines; if (!r) return null;
  }
}

/** The extra screens and what their buttons do. `app` is { A, show, draw, load, refreshProducts }. */
export function extras(app) {
  const { show, draw, load, refreshProducts } = app;
  const screens = {
    /** Orders to suppliers, moves between shops, and offers. */
    async orders() {
      const manager = rank(S.me.user) > 1, more = S.me.shops.length > 1; await refreshProducts();
      const [orders, moves, deals] = await Promise.all([api('/orders'), more ? api('/transfers') : [], api('/deals')]); S.data = { orders, moves, deals };
      const open = orders.filter(o => ['sent', 'part'].includes(o.status)).length, waiting = moves.filter(m => m.incoming && m.status === 'sent').length;
      return `${top('Orders and offers', `${open ? `${many(open, 'order')} on the way` : 'No orders on the way'}${waiting ? `, and ${many(waiting, 'box', 'boxes')} from your other shops to accept` : ''}.`, 'van', `${btn('orderAuto', 'Order what is low', {}, 'go')}${btn('orderNew', 'New order')}${btn('deal', 'Add an offer')}${more ? btn('moveNew', 'Send stock to a shop') : ''}`)}
        <section class="panel"><h2>Orders to suppliers</h2>${table(['Order', '#Cost', 'Status'], orders.map(o => [`<b>${esc(o.supplier ?? 'No supplier')}</b><br><span class="muted">Order ${o.id}, ${when(o.created_at)}<br>${esc(o.lines.map(l => `${l.qty} ${l.name}`).join(', ').slice(0, 90))}</span>`, gbp(o.total), `<span class="${o.status === 'draft' || o.status === 'part' ? 'tag' : ''}">${word(o.status)}</span><div class="notes">${o.status === 'draft' ? btn('orderSend', 'Send', { id: o.id }, 'go') : ''}${['sent', 'part'].includes(o.status) ? btn('orderIn', 'Book in', { id: o.id }, 'go') : ''}${['draft', 'sent'].includes(o.status) ? btn('orderStop', 'Cancel', { id: o.id }, 'plain') : ''}</div>`]), 'No orders yet. Start with what is running low.', 'van')}</section>
        ${more ? `<section class="panel"><h2>Stock between your shops</h2>${table(['When', 'From', 'To', 'What', 'Status', ''], moves.map(m => [when(m.sent_at), esc(m.from), esc(m.to), esc(m.lines.map(l => `${l.qty} ${l.name}`).join(', ').slice(0, 90)), word(m.status), m.status === 'sent' ? btn('moveDone', m.incoming ? 'Accept' : 'Take back', { id: m.id }, m.incoming ? 'go' : 'plain') : '']), 'Nothing has moved between your shops yet.', 'count')}</section>` : ''}
        <section class="panel"><h2>Offers across products</h2>${table(['Offer', 'Products', '#Price', 'Dates', ''], deals.map(d => [`<b>${esc(d.name)}</b>`, esc((d.products ?? '').slice(0, 90)), `${d.qty} for ${gbp(d.price)}`, d.active ? `${d.startsOn ? day(d.startsOn) : 'Now'} to ${d.endsOn ? day(d.endsOn) : 'when you stop it'}` : 'Stopped', manager ? btn('deal', 'Change', { id: d.id }, 'plain') : '']), 'No offers yet. Try "any 3 for £5" on snacks or mixers.', 'basket')}</section>`;
    },
    /** One week of shifts, and who is on holiday. */
    async rota() {
      const manager = rank(S.me.user) > 1, from = (S.week ??= mondayOf(today())), [w, leave] = await Promise.all([api(`/rota?from=${from}`), manager ? api('/leave') : []]); S.data = { ...w, leave };
      const asked = leave.filter(l => l.status === 'asked'), mine = w.shifts.filter(s => s.userId === S.me.user.id), hours = w.shifts.reduce((t, s) => t + (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 36e5, 0);
      return `${top('Rota', `${day(from)} to ${day(shift(from, 6))}. ${mine.length ? `You have ${many(mine.length, 'shift')}.` : 'You have no shifts this week.'}${manager ? ` ${Math.round(hours * 10) / 10} hours planned.` : ''}`, 'mine', `${btn('week', 'Earlier', { by: -7 })}${btn('week', 'This week', { by: 0 })}${btn('week', 'Later', { by: 7 })}${manager ? btn('shift', 'Add a shift', {}, 'go') + btn('weekCopy', 'Copy last week') : ''}`)}
        ${asked.length ? `<section class="panel tint"><h2>Holiday requests</h2>${table(['Who', 'Dates', '#Days', ''], asked.map(l => [esc(l.name), `${day(l.from)} to ${day(l.to)}${l.kind === 'unpaid' ? ' (unpaid)' : ''}`, l.days, `<div class="notes">${btn('leaveYes', 'Approve', { id: l.id }, 'go')}${btn('leaveNo', 'Decline', { id: l.id })}</div>`]))}</section>` : ''}
        <div class="week">${Array.from({ length: 7 }, (_, i) => shift(from, i)).map(d => { const on = w.shifts.filter(s => dateAt(s.startsAt) === d), off = w.away.filter(a => a.from <= d && a.to >= d); return `<section class="panel ${d === today() ? 'now' : ''}"><h2>${day(d)}</h2>${on.map(s => `<${manager ? `button data-act="shift" data-id="${s.id}"` : 'div'} class="on ${s.userId === S.me.user.id ? 'me' : ''}"><b>${esc(s.name)}</b><span>${clockAt(s.startsAt)} to ${clockAt(s.endsAt)}</span>${s.note ? `<small>${esc(s.note)}</small>` : ''}</${manager ? 'button' : 'div'}>`).join('')}${off.map(a => `<div class="off"><b>${esc(a.name)}</b><span>On holiday</span></div>`).join('')}${on.length || off.length ? '' : '<p class="muted">Nobody yet</p>'}</section>`; }).join('')}</div>`;
    },
    /** Every shop in the business side by side. */
    async shops() {
      const [list, people] = await Promise.all([api('/shops'), api('/access')]); S.data = { list, people }; const total = list.reduce((t, s) => t + s.today, 0);
      return `${top('Your shops', list.length > 1 ? `${gbp(total)} taken today across ${list.length} shops.` : 'You have one shop. Add another whenever you open it.', 'van', btn('shopNew', 'Add a shop', {}, 'go'))}
        <div class="cols">${list.map(s => `<section class="panel ${s.here ? 'tint' : ''}"><h2>${esc(s.name)}</h2><div class="big">${gbp(s.today)}</div><p>today, from ${many(s.sales, 'sale')}</p><p>${gbp(s.week)} in the last 7 days. ${many(s.working ?? 0, 'person', 'people')} working now.</p>${s.here ? '<span class="tag">You are here</span>' : btn('shopOpen', 'Open this shop', { id: s.id }, 'go')}</section>`).join('')}</div>
        ${people.length ? `<section class="panel"><h2>Who else can work in ${esc(S.me.shop.name)}</h2><p>People from your other shops.</p>${table(['Name', 'Their shop', 'Role', ''], people.map(p => [esc(p.name), esc(p.shop), esc(p.role), btn('access', p.allowed ? 'Stop access' : 'Allow', { id: p.id, on: p.allowed ? '' : 1 }, p.allowed ? '' : 'go')]))}</section>` : ''}`;
    },
    /** Data protection: requests to answer, the notice, and what is kept. */
    async privacy() {
      const [n, list, c] = await Promise.all([api('/privacy'), api('/privacy/requests'), api('/settings')]); S.data = { list, privacy: c.privacy }; const open = list.filter(r => !r.closedAt);
      return `${top('Privacy', open.length ? `${many(open.length, 'request')} to answer${open.some(r => r.late) ? ', and at least one is overdue' : ''}.` : 'Nothing is waiting for an answer.', 'security', `${btn('request', 'Write down a request', {}, 'go')}${btn('breach', 'Record a data breach')}${btn('notice', 'Edit the privacy notice')}`)}
        <section class="panel"><h2>Requests, complaints and breaches</h2>${table(['Type', 'Who and what', 'Answer by', ''], list.map(r => [`<b>${word(r.kind)}</b>`, `${r.person ? `${esc(r.person)}: ` : ''}${esc(r.detail)}${r.outcome ? `<br><span class="muted">Done: ${esc(r.outcome)}</span>` : ''}`, r.closedAt ? 'Closed' : `<span class="${r.late ? 'bad' : ''}">${when(r.dueAt)}</span>${r.acknowledgedAt ? '' : '<br><span class="tag">Not acknowledged</span>'}`, r.closedAt ? '' : `<div class="notes">${r.acknowledgedAt ? '' : btn('requestSeen', 'Acknowledged', { id: r.id })}${btn('requestDone', 'Close', { id: r.id }, 'go')}</div>`]), 'No requests yet. Anyone can ask from My work, or you can write one down here.', 'shield')}</section>
        <section class="panel pictured">${bit('shield')}<h2>If data is lost or stolen</h2><p>Write it down straight away. You have 72 hours to tell the regulator if people could be harmed, and this screen counts them for you. <a href="${esc(n.regulatorUrl)}" target="_blank" rel="noopener">${esc(n.regulator)}</a></p></section>
        <section class="panel"><h2>What is kept, why, and for how long</h2>${holds(n)}</section>`;
    },
  };

  const actions = {
    /** Make an order for everything that is running low, one per supplier. */
    orderAuto: async () => {
      const groups = Object.entries(await api('/stock/order')).map(([name, items]) => [name, items.filter(i => i.suggest)]).filter(g => g[1].length); if (!groups.length) return toast('Nothing needs ordering right now');
      if (!await ask({ title: 'Order what is low', pic: 'van', ok: `Make ${many(groups.length, 'order')}`, body: groups.map(([n, items]) => `<h3>${esc(n)}</h3>${table(['Product', '#Order'], items.map(i => [esc(i.name), i.suggest]))}`).join('') })) return;
      for (const [name, items] of groups) await api('/orders', { supplierId: S.me.suppliers.find(s => s.name === name)?.id ?? null, lines: items.map(i => ({ productId: S.products.find(p => p.name === i.name).id, qty: i.suggest })) });
      toast('Orders made. Check and send them.'); show();
    },
    /** Make an order by hand. */
    orderNew: async () => {
      const s = await ask({ title: 'New order', pic: 'van', ok: 'Choose products', body: `${select('Supplier', 'supplierId', [['', 'None'], ...S.me.suppliers.map(x => [x.id, x.name])], '')}${field('Note (optional)', 'note', '', 'maxlength="200"')}` }); if (!s) return;
      const lines = await pickLines('What to order', { finish: 'Make this order' }); if (!lines) return;
      await api('/orders', { supplierId: Number(s.supplierId) || null, note: s.note, lines }); toast('Order made. Check and send it.'); show();
    },
    /** Send an order, by email when the supplier has an address. */
    orderSend: async d => { const o = S.data.orders.find(x => x.id === Number(d.id)); const r = await ask({ title: `Send order ${o.id}`, pic: 'van', ok: o.canEmail ? 'Email it to them' : 'I have sent it myself', body: `${table(['Product', '#Order'], o.lines.map(l => [esc(l.name), l.qty]))}${o.canEmail ? `<p>${esc(o.supplier)} gets the list by email, without your prices.</p><button type="button" data-pick="self">I have already sent it myself</button>` : '<p>This supplier has no email address, so send it your usual way.</p>'}` }); if (!r) return; await api('/orders/send', { id: o.id, email: r !== 'self' && o.canEmail }); toast('Order marked as sent'); show(); },
    /** Book in what arrived from an order. */
    orderIn: async d => {
      const o = S.data.orders.find(x => x.id === Number(d.id));
      await ask({ title: `Order ${o.id} has arrived`, pic: 'van', ok: 'Book in', body: `<p>Change any number that is different on the delivery.</p>${table(['Product', '#Arrived'], o.lines.map(l => [esc(l.name), `<input type="number" min="0" name="q${l.productId}" aria-label="How many ${esc(l.name)} arrived" value="${Math.max(0, l.qty - l.received)}">`]))}${check('Nothing more is coming on this order', 'finish', true)}`,
        save: async f => { const lines = o.lines.map(l => ({ productId: l.productId, qty: Number(f[`q${l.productId}`]) })).filter(l => l.qty); if (!lines.length) throw new Error('Enter what arrived'); await api('/orders/receive', { id: o.id, lines, finish: !!f.finish }); toast('Delivery booked in'); show(); } });
    },
    /** Cancel an order. */
    orderStop: async d => { if (await ask({ title: 'Cancel this order?', pic: 'van', ok: 'Cancel order', cancel: 'Keep it', body: '<p>If it has already been sent, tell the supplier too.</p>' })) { await api('/orders/cancel', { id: Number(d.id) }); show(); } },
    /** Send stock to another shop. */
    moveNew: async () => { const s = await ask({ title: 'Send stock to a shop', pic: 'van', ok: 'Choose products', body: select('Where to?', 'toShop', S.me.shops.filter(x => x.id !== S.me.shop.id).map(x => [x.id, x.name])) }); if (!s) return; const lines = await pickLines('What is going?', { finish: 'Send it' }); if (!lines) return; await api('/transfers', { toShop: Number(s.toShop), lines }); toast('On its way. They accept it at the other shop.'); show(); },
    /** Accept stock from another shop, or take back what was sent. */
    moveDone: async d => {
      const id = Number(d.id), r = await api('/transfers/finish', { id });
      if (r.unknown) await ask({ title: 'Which of your products are these?', pic: 'scanner', ok: 'Accept', body: `<p>These are not on this shop’s system yet. Match them, or add them in Stock first.</p>${r.unknown.map(u => productPick(`${u.qty} x ${esc(u.name)}`).replace('name="productId"', `name="m${u.productId}"`)).join('')}`, save: async f => { const x = await api('/transfers/finish', { id, match: Object.fromEntries(r.unknown.map(u => [u.productId, need(f[`m${u.productId}`], `Match ${u.name}`)])) }); if (x.unknown) throw new Error('Match every line'); } });
      toast('Stock updated'); await refreshProducts(); show();
    },
    /** Add or change an offer. */
    deal: async d => {
      const o = S.data.deals?.find(x => x.id === Number(d.id)) ?? {};
      await ask({ title: o.id ? 'Change offer' : 'Add an offer', pic: 'basket', body: `${field('Name on the till and receipt', 'name', o.name ?? '', 'required maxlength="60" placeholder="Any 3 for £5"')}<div class="row">${field('How many', 'qty', o.qty ?? 3, 'type="number" min="2" max="24" required')}${money('Price for all of them', 'price', o.price, 'required')}</div><div class="row">${field('First day (optional)', 'startsOn', o.startsOn ?? '', 'type="date"')}${field('Last day (optional)', 'endsOn', o.endsOn ?? '', 'type="date"')}</div><label>Find products<input name="find" autocomplete="off"></label><fieldset class="choices tall"><legend>Products in the offer</legend>${S.products.map(p => `<label data-name="${esc(p.name.toLowerCase())}"><input type="checkbox" name="d${p.id}" ${o.productIds?.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</fieldset>${o.id ? check('This offer is running', 'active', o.active) : ''}`,
        ready: f => { f.elements.find.oninput = e => f.querySelectorAll('[data-name]').forEach(l => (l.hidden = !l.dataset.name.includes(e.target.value.toLowerCase().trim()))); },
        save: async f => { const productIds = S.products.filter(p => f[`d${p.id}`]).map(p => p.id); if (!productIds.length) throw new Error('Tick the products in the offer'); await api('/deals', { id: o.id, name: f.name, qty: Number(f.qty), price: pence(f.price, 'Price'), startsOn: f.startsOn || null, endsOn: f.endsOn || null, productIds, active: o.id ? !!f.active : true }); S.me = await api('/me'); toast('Offer saved'); show(); } });
    },
    /** Add many products from a wholesaler's price file. */
    importFile: async () => {
      const F = [['code', 'Barcode', /bar|ean|gtin|upc/i], ['name', 'Name', /name|desc|product|item/i], ['cost', 'Cost', /cost|trade|wholesale|nett?/i], ['price', 'Selling price', /rrp|retail|sell|price/i], ['caseSize', 'Case size', /case|pack|size/i]]; let rows;
      const got = await ask({ title: 'Import a price file', pic: 'receipt', ok: 'Next', body: `<p>Most wholesalers can send a spreadsheet of products. Save it as CSV, then choose it here. You see every change before anything is saved.</p><label>File<input type="file" name="file" accept=".csv,.txt,text/csv" required></label>`, save: async d => { if (d.file.size > 1_800_000) throw new Error('That file is too big. Split it in two.'); rows = readCsv(await d.file.text()); if (rows.length < 2) throw new Error('That file has no rows'); return true; } }); if (!got) return;
      const heads = rows[0], taken = new Set(), guess = r => { const i = heads.findIndex((h, k) => !taken.has(k) && r.test(h)); if (i >= 0) taken.add(i); return i; }, body = f => ({ categoryId: Number(f.categoryId), supplierId: Number(f.supplierId) || null, prices: !!f.prices, rows: rows.slice(1).map(r => Object.fromEntries(F.map(([k]) => { const v = f[k] === '-1' ? null : r[Number(f[k])]; return [k, v == null || v === '' ? null : k === 'cost' || k === 'price' ? Math.round(Number(v.replace(/[£,\s]/g, '')) * 100) : k === 'caseSize' ? Number(v) : v]; }))) }); let kept, seen;
      const go = await ask({ title: 'Which column is which?', pic: 'count', ok: 'Check the file', body: `${F.map(([k, t, r]) => select(t, k, [[-1, 'Not in the file'], ...heads.map((h, i) => [i, h || `Column ${i + 1}`])], guess(r))).join('')}${select('Put new products in', 'categoryId', S.me.categories.map(c => [c.id, c.name]))}${select('Supplier', 'supplierId', [['', 'None'], ...S.me.suppliers.map(s => [s.id, s.name])], '')}${check('Also change my selling prices to match the file', 'prices', false)}`, save: async f => { kept = body(f); seen = await api('/products/import', kept); } }); if (!go) return;
      if (await ask({ title: 'Check before saving', pic: 'count', ok: seen.add + seen.change ? 'Save these changes' : null, body: `<div class="takings"><div><b>${seen.add}</b>new</div><div><b>${seen.change}</b>changed</div><div><b>${seen.same}</b>the same</div><div><b>${seen.problemCount}</b>skipped</div></div>${seen.examples.map(x => `<p>${esc(x)}</p>`).join('')}${seen.problems.length ? table(['#Row', 'Problem'], seen.problems.map(p => [p.n + 1, esc(p.problem)])) : ''}` })) { await api('/products/import', { ...kept, apply: true }); toast('Products saved'); await refreshProducts(); show(); }
    },

    /** Move to another week. */
    week: d => { S.week = Number(d.by) ? shift(S.week, Number(d.by)) : mondayOf(today()); show(); },
    /** Repeat last week's shifts in this one. */
    weekCopy: async () => { const r = await api('/rota/copy', { to: S.week }); toast(`${many(r.added, 'shift')} copied${r.skipped ? `, ${r.skipped} skipped because of a clash or holiday` : ''}`); show(); },
    /** Add, change or remove a shift. */
    shift: async d => {
      const s = S.data.shifts.find(x => x.id === Number(d.id)) ?? {}, at = (dt, t) => { const u = new Date(`${dt}T${t}:00Z`), real = new Date(new Date(u).toLocaleString('en-US', { timeZone: S.me.shop.timezone }) + ' UTC'); return new Date(2 * u - real).toISOString(); };
      const r = await ask({ title: s.id ? 'Change shift' : 'Add a shift', pic: 'hours', body: `${select('Who', 'userId', S.me.team.map(t => [t.id, t.name]), s.userId)}${field('Day', 'day', s.id ? dateAt(s.startsAt) : S.week > today() ? S.week : today(), 'type="date" required')}<div class="row">${field('Starts', 'from', s.id ? clockAt(s.startsAt) : '09:00', 'type="time" required')}${field('Finishes', 'to', s.id ? clockAt(s.endsAt) : '17:00', 'type="time" required')}</div>${field('Note (optional)', 'note', s.note ?? '', 'maxlength="100"')}${s.id ? '<button type="button" class="stop" data-pick="remove">Remove this shift</button>' : ''}`,
        save: async f => { const startsAt = at(f.day, f.from), endsAt = at(f.to > f.from ? f.day : shift(f.day, 1), f.to); await api('/rota', { id: s.id, userId: Number(f.userId), startsAt, endsAt, note: f.note }); } });
      if (r === 'remove') await api('/rota/remove', { id: s.id }); if (r) { toast('Rota saved'); show(); }
    },
    /** Approve a holiday, checking the allowance. */
    leaveYes: async d => { const id = Number(d.id); let r; try { r = await api('/leave', { id, approve: true }); } catch (e) { if (e.code !== 'over') throw e; if (!await ask({ title: 'Over their allowance', pic: 'hours', ok: 'Approve anyway', body: `<p>${esc(e.message)}.</p>` })) return; r = await api('/leave', { id, approve: true, anyway: true }); } toast(r.clashes ? `Approved. ${many(r.clashes, 'shift')} in that time still need covering.` : 'Holiday approved'); show(); },
    /** Decline a holiday. */
    leaveNo: async d => { await api('/leave', { id: Number(d.id), approve: false }); toast('Holiday declined'); show(); },
    /** Ask for time off. */
    leaveAsk: async () => { const l = await api('/my/leave'); await ask({ title: 'Ask for time off', pic: 'hours', ok: 'Send request', body: `<p>You have ${l.left} of ${l.allowance} days left this year.</p><div class="row">${field('First day', 'from', '', 'type="date" required')}${field('Last day', 'to', '', 'type="date" required')}</div><div class="row">${field('Working days it uses', 'days', '', 'type="number" min="1" required')}${select('Type', 'kind', [['holiday', 'Paid holiday'], ['unpaid', 'Unpaid']])}</div>`, save: async f => { await api('/my/leave', { ...f, days: Number(f.days) }); toast('Sent to your manager'); show(); } }); },
    /** Withdraw your own request. */
    leaveStop: async d => { await api('/my/leave/cancel', { id: Number(d.id) }); toast('Request withdrawn'); show(); },

    /** Work in another of your shops. */
    shopOpen: async d => { if (S.basket.length || S.queue.length) return toast('Finish this shop’s sales first'); await api('/shops/open', { id: Number(d.id) }); store.set('parked', S.parked = []); await load(); draw(); toast(`You are now in ${S.me.shop.name}`); },
    /** Choose a shop from your name at the top. */
    shopPick: async () => { const id = await ask({ title: 'Which shop?', pic: 'van', ok: null, cancel: 'Close', body: `<div class="stack">${S.me.shops.map(s => `<button type="button" data-pick="${s.id}">${esc(s.name)}${s.id === S.me.shop.id ? ' (here)' : ''}</button>`).join('')}</div>` }); if (id && Number(id) !== S.me.shop.id) await actions.shopOpen({ id }); },
    /** Add another shop. */
    shopNew: async () => { const r = await ask({ title: 'Add a shop', pic: 'van', ok: 'Add shop', body: `${field('Shop name', 'name', '', 'required maxlength="80"')}${select('Where is it?', 'nation', S.me.rules.nations.map(n => [n, WORDS[n]]), S.me.shop.nation)}`, save: f => api('/shops', f) }); if (r) { toast('Shop added. Open it to set it up.'); S.me = await api('/me'); draw(); } },
    /** Let somebody from another shop work here, or stop them. */
    access: async d => { await api('/access', { userId: Number(d.id), allowed: !!d.on }); toast('Access changed'); show(); },

    /** Write down a data request that came by phone, letter or email. */
    request: () => ask({ title: 'Write down a request', pic: 'shield', body: `<p>Anyone can ask in any way, even in a chat at the counter. You usually have ${S.me.rules.replyDays ?? 30} days.</p>${choices('What do they want?', 'kind', ['access', 'correct', 'erase', 'object', 'complaint'].map(k => [k, WORDS[k]]))}${field('Who is asking?', 'person', '', 'maxlength="200"')}<label>What they said<textarea name="detail" rows="3" maxlength="4000" required></textarea></label>${field('When it arrived', 'receivedAt', daysAgo(0), 'type="date" required')}`, save: async f => { await api('/privacy/requests', { ...f, receivedAt: f.receivedAt === today() ? null : f.receivedAt }); toast('Saved. The clock is running.'); show(); } }),
    /** Record lost or stolen data. */
    breach: () => ask({ title: 'Record a data breach', pic: 'warning', ok: 'Start the 72 hours', body: `<p>Examples: a lost tablet, a payslip sent to the wrong person, or somebody else using an account.</p><label>What happened, whose data, and what you have done so far<textarea name="detail" rows="4" maxlength="4000" required></textarea></label>${field('When you found out', 'receivedAt', '', 'type="datetime-local"')}<p>If an account is involved, also sign everyone out in Set up.</p>`, save: async f => { await api('/privacy/requests', { kind: 'breach', detail: f.detail, receivedAt: f.receivedAt ? new Date(f.receivedAt).toISOString() : null }); toast('Recorded. You have 72 hours.'); show(); } }),
    /** Note that somebody was told their request arrived. */
    requestSeen: async d => { await api('/privacy/requests/update', { id: Number(d.id) }); toast('Marked as acknowledged'); show(); },
    /** Close a request with what was done. */
    requestDone: d => ask({ title: 'Close this request', pic: 'done', ok: 'Close it', body: '<label>What was done?<textarea name="outcome" rows="3" maxlength="4000" required></textarea></label>', save: async f => { await api('/privacy/requests/update', { id: Number(d.id), outcome: f.outcome }); toast('Closed'); show(); } }),
    /** Change what the privacy notice says about this shop. */
    notice: () => ask({ title: 'Privacy notice', pic: 'shield', body: `${field('Who people can contact about their data', 'contact', S.data.privacy.contact, 'maxlength="200" placeholder="privacy@yourshop.co.uk"')}<label>Anything else to tell people, such as cameras in the shop<textarea name="extra" rows="4" maxlength="2000">${esc(S.data.privacy.extra)}</textarea></label>`, save: async f => { await api('/settings', { key: 'privacy', value: f }); toast('Notice saved'); show(); } }),
    /** Ask the owner about your own data. */
    myRequest: () => ask({ title: 'About my data', pic: 'shield', ok: 'Send', body: `${choices('What would you like?', 'kind', ['correct', 'erase', 'object', 'complaint'].map(k => [k, WORDS[k]]))}<label>Tell the owner more<textarea name="detail" rows="3" maxlength="4000" required></textarea></label>`, save: async f => { const r = await api('/my/privacy', f); toast(`Sent. You should hear back within ${r.days} days.`); } }),
    /** Remove a leaver's details. */
    erase: async d => { const u = S.data.staff.find(x => x.id === Number(d.id)), r = await ask({ title: `Remove ${u.name}’s details?`, pic: 'shield', ok: 'Remove for good', body: `<p>Their name, email, password and pay rate are deleted now and cannot be brought back. Their sales stay under a number, because tax records must stay whole. If they were paid, their name stays locked away with their payslips until the law allows it to go.</p>${passwordBox()}`, save: f => api('/staff/erase', { id: u.id, password: f.password }) }); if (r) { toast(r.keptUntil ? `Removed. Pay records are kept until ${r.keptUntil}.` : 'Removed'); show(); } },

    /** Where you are signed in, with a way to end any of them. */
    devices: async () => { const list = await api('/my/devices'), r = await ask({ title: 'Where I am signed in', pic: 'phone', ok: null, cancel: 'Close', body: `<div class="stack">${list.map(x => `<button type="button" ${x.here ? 'disabled' : `data-pick="${x.id}"`}><span>${esc(x.device ?? 'A device')}</span><small>${x.here ? 'This device' : `Used ${when(x.seen_at)}. Press to sign out`}</small></button>`).join('')}</div>${list.length > 1 ? '<button type="button" class="stop" data-pick="all">Sign out every other device</button>' : ''}` }); if (!r) return; const n = await api('/my/devices/end', r === 'all' ? {} : { id: r }); toast(`${n.count} signed out`); },
    /** Change your till PIN. */
    pinChange: () => ask({ title: 'Change till PIN', pic: 'shield', body: `${field('Your password', 'current', '', 'type="password" autocomplete="current-password" required')}${field('New PIN', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off" required')}`, save: async f => { await api('/pin', f); toast('PIN changed'); } }),
    /** Recent sign-ins and blocked attempts. */
    securityLog: async () => { const l = await api('/security'); await ask({ title: 'Sign-ins and blocked attempts', pic: 'shield', ok: null, cancel: 'Close', body: table(['When', 'Who', 'What', 'From'], l.map(x => [when(x.at), esc(x.name ?? 'Unknown'), esc(x.event.replaceAll('_', ' ')) + (x.detail ? `<br><span class="detail">${esc(x.detail)}</span>` : ''), `${esc(x.device ?? '')}<br><span class="detail">${esc(x.ip ?? '')}</span>`]), 'Nothing yet.', 'shield') }); },
    /** Send an invitation again. */
    inviteAgain: async d => { await api('/staff/invite', { id: Number(d.id) }); toast('Invitation sent again'); },

    /** Choose and set up any plug-in. The form is drawn from what the server says the plug-in needs. */
    connect: async d => {
      const k = S.data.integrations.find(i => i.kind === d.kind); let extra = {}, kept, question = null;
      for (;;) {
        const r = await ask({ title: question ? 'One more choice' : k.title, pic: { payments: 'card', catalogue: 'scanner', events: 'chart' }[k.kind], ok: question ? 'Use this one' : 'Check and save',
          body: question ? (question.options.length ? choices('Found on your account', question.field, question.options.map(o => [o.id, `${o.name}${o.online === false ? ' (switched off)' : ''}`])) : '<p>Nothing was found on that account yet. Add it there, then come back.</p>')
            : `${choices('Which one?', 'provider', k.plugins.map(p => [p.name, p.title]))}${k.plugins.map(p => `<div data-for="${p.name}" class="stack"><p>${esc(p.about)}</p>${p.fields.filter(f => f.type !== 'choice').map(f => box(p, f, k)).join('')}</div>`).join('')}${passwordBox()}`,
          ready: f => { if (question) return; const see = () => f.querySelectorAll('[data-for]').forEach(x => { x.hidden = x.dataset.for !== f.elements.provider.value; x.querySelectorAll('input,select').forEach(i => (i.disabled = x.hidden)); }); f.querySelector(`[name=provider][value="${k.chosen}"]`).checked = true; f.addEventListener('change', see); see(); },
          save: async f => { if (question) { if (!question.options.length) return { none: true }; extra = { [question.field]: f[question.field] }; } else { const p = k.plugins.find(x => x.name === f.provider); kept = { kind: k.kind, provider: p.name, password: f.password, values: Object.fromEntries(p.fields.map(x => [x.name, x.type === 'checkbox' ? !!f[x.name] : f[x.name] ?? ''])) }; } return api('/settings/integration', { ...kept, values: { ...kept.values, ...extra } }); } });
        if (!r || r.none) return; if (r.choose) { question = r.choose; continue; }
        S.me = await api('/me'); toast('Saved and switched on'); return draw();
      }
    },
    /** Try a connection. */
    connectTest: async d => { await api('/settings/integration/test', { kind: d.kind }); toast('It answered. All good.'); },
    /** Make a key for another system. */
    keyNew: async () => { const r = await ask({ title: 'Key for another system', pic: 'shield', ok: 'Make key', body: `<p>Lets accounting or stock software use this shop, and nothing more than you tick.</p>${field('What is it for?', 'name', '', 'required maxlength="60"')}${choices2('It may', Object.entries(S.me.rules.scopes).map(([k, t]) => [k, t, false]))}${passwordBox()}`, save: f => api('/keys', { name: f.name, password: f.password, scopes: Object.keys(S.me.rules.scopes).filter(k => f[`p_${k}`]) }) }); if (r) { await ask({ title: 'Copy this key now', pic: 'shield', ok: 'I have saved it', cancel: null, body: `<p>It is shown once. Treat it like a password.</p><p class="key">${esc(r.key)}</p>` }); show(); } },
    /** Switch a key off. */
    keyStop: async d => { if (await ask({ title: 'Switch this key off?', pic: 'shield', ok: 'Switch off', body: '<p>The other system stops working straight away.</p>' })) { await api('/keys/revoke', { id: Number(d.id) }); toast('Key switched off'); show(); } },
    /** Open the screen that faces the customer. */
    customer: () => { open('/#display', 'stokzo-display'); toast('Drag the new window to the customer’s screen'); },
    /** Save the order list as a file. */
    orderFile: async () => { const g = await api('/stock/order'); download('order-list.csv', `\ufeffSupplier,Product,Order\r\n${Object.entries(g).flatMap(([s, items]) => items.filter(i => i.suggest).map(i => [s, i.name, i.suggest].map(x => `"${String(x).replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`).join(','))).join('\r\n')}`, 'text/csv'); },
  };
  return { screens, actions };
}
/** One box of a plug-in's form. */
function box(plugin, f, k) {
  const v = k.chosen === plugin.name ? k.values[f.name] : undefined;
  if (f.type === 'checkbox') return check(esc(f.label), f.name, v);
  if (f.type === 'select') return select(esc(f.label), f.name, f.options, v);
  return field(esc(f.label) + (f.secret && f.saved ? ' (saved; leave empty to keep it)' : f.optional ? ' (optional)' : ''), f.name, f.secret ? '' : v ?? '', `type="${f.secret ? 'password' : f.type === 'url' ? 'url' : 'text'}" autocomplete="off" maxlength="${f.max ?? 500}" ${f.optional || f.secret ? '' : 'required'} ${f.hint ? `placeholder="${esc(f.hint)}"` : ''}`);
}
/** What is kept, why, and for how long, as a table. */
const holds = n => table(['What', 'Whose', 'Why', 'How long'], n.holds.map(h => [`<b>${esc(h.what)}</b>`, esc(h.who), `${esc(h.why)}<br><span class="muted">${esc(h.basis)}</span>`, esc(h.keep)]));

/* ---------- Pages that need no sign-in ---------- */
/** The page behind a link in an email: choose a password, and a PIN when joining. */
export function linkPage(token, back) {
  history.replaceState(null, '', location.pathname); // the link never stays in the address bar or the history
  $('#app').innerHTML = `<div class="login team"><aside><a class="logo" href="/" aria-label="Stokzo home">${NAME}</a><div class="view">${scene('security')}<p>Choose a password only you know.</p></div></aside><main><form id="set"><h1>Choose your password</h1><p>Three random words work well, such as a colour, an animal and a place.</p>${field('New password', 'password', '', 'type="password" autocomplete="new-password" required')}${field('The same again', 'again', '', 'type="password" autocomplete="new-password" required')}${field('Till PIN, only if you are new here', 'pin', '', 'type="password" inputmode="numeric" autocomplete="off"')}<div class="err" role="alert"></div><button class="go">Save and sign in</button></form></main></div>`;
  $('#set').onsubmit = async e => {
    e.preventDefault(); const f = e.target, d = Object.fromEntries(new FormData(f)), err = f.querySelector('.err'); err.textContent = '';
    if (d.password !== d.again) return void (err.textContent = 'The two passwords are different');
    try { const r = await api('/use-link', { token, password: d.password, pin: d.pin || undefined }); toast('Password saved. Sign in with it now.'); location.hash = r.door; back(); } catch (x) { err.textContent = x.message; }
  };
}
/** The public privacy notice. */
export async function noticePage() {
  const { privacy: n } = await api('/public');
  $('#app').innerHTML = `<div class="front"><header><a class="logo" href="#" aria-label="Stokzo home">${NAME}</a><a class="btn" href="#">Back</a></header><main class="paper"><h1>Privacy notice</h1><p>${esc(n.app)} is the till and staff system your shop uses. Your shop decides what it is used for. This is what it holds.</p>${holds(n)}<h2>Your rights</h2><p>You can ask for a copy of your data, or ask for it to be corrected, deleted, or no longer used in a certain way. You can also complain. Ask the shop, or sign in and open My work. You should have an answer within ${n.replyDays} days.</p><h2>Cookies</h2><p>${esc(n.cookies)}</p><h2>Contact</h2><p>${n.contact ? `Write to ${esc(n.contact)}. ` : 'Speak to the shop owner. '}If you are not happy with the answer, you can complain to the <a href="${esc(n.regulatorUrl)}" target="_blank" rel="noopener">${esc(n.regulator)}</a>.</p></main></div>`;
}

/* ---------- The screen that faces the customer ---------- */
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('stokzo-display') : null;
/** Tell the customer screen what is in the basket. */
export const showCustomer = v => channel?.postMessage(v);
/** Draw the customer screen, and keep it up to date with the till beside it. */
export function displayPage() {
  const paint = v => { $('#app').innerHTML = `<div class="display"><header><span class="logo" role="img" aria-label="Stokzo">${NAME}</span><strong>${esc(v?.shop ?? '')}</strong></header>${v?.lines?.length ? `<main><ul class="lines">${v.lines.map(l => `<li><div>${esc(l.name)}${l.deal ? `<small>${esc(l.deal)}</small>` : ''}</div><span>${l.qty}</span><div class="num">${gbp(l.total)}</div></li>`).join('')}</ul><div class="lead"><p>Total</p><h1>${gbp(v.total)}</h1></div></main>` : `<main class="hi">${scene('stock')}<h1>${v?.change ? `${gbp(v.change)} change` : v?.thanks ? 'Thank you' : 'Welcome'}</h1><p>${v?.thanks ? 'See you soon.' : `Think ${v?.looksOver ?? 25}: we may ask for ID.`}</p></main>`}</div>`; };
  paint(); channel?.addEventListener('message', e => paint(e.data)); channel?.postMessage('hello');
}
/** Answer a customer screen that has just opened. */
export const onCustomerOpen = fn => channel?.addEventListener('message', e => { if (e.data === 'hello') fn(); });
