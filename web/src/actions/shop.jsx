// What the buttons do on the Money, Checks, Helpers, Online and Neighbours screens, and on a self-checkout.
import { useState } from 'react';
import { oldEnough } from '../../../shared/rules.js';
import { A } from '../lib/actions.js';
import { api, refreshProducts, reloadMe } from '../lib/api.js';
import { S, amountOf, byId, changed, countOf, memory, refresh, toast, today, typedCount } from '../lib/store.js';
import { addLine, basketChanged, canChange, ruleOf } from '../lib/basket.js';
import { gbp, need, pence, shiftDate, when } from '../lib/format.js';
import { keep, now } from './customers.jsx';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Area, Check, Choices, Field, Money, PasswordBox, PinBox, ProductPick, Row, Select, Table } from '../ui/controls.jsx';

/** Something in the list on this screen. */
const row = (d, list = S.data.d?.list ?? S.data.list ?? S.data.d?.items) => list.find(x => x.id === Number(d.id) || x.id === d.id);
/** Send something, say so, and draw the screen again. */
const act = async (path, body, words) => { const r = await api(path, body); toast(words); refresh(); return r; };
/** Open a file the server makes. */
const openFile = url => { const a = document.createElement('a'); a.href = url; a.download = ''; a.click(); };

/** Make a photo small enough to send, and clear enough to read. */
async function shrink(file) {
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That file is not a photo'); }), c = document.createElement('canvas'); let size = Math.min(1, 2200 / Math.max(pic.width, pic.height));
  for (let q = .85; ; q -= .12) { c.width = Math.round(pic.width * size); c.height = Math.round(pic.height * size); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height); const url = c.toDataURL('image/jpeg', q); if (url.length * .75 < S.me.rules.photoBytes * .85) return url; if (q < .5) size *= .8; }
}
/** One line of an invoice, to check against what is in the box. */
function InvoiceLine({ l, i }) {
  const [pick, change] = useState(!l.productId), [got, set] = useState(String(typedCount(l, l.billed))), short = Number(got) < Number(typedCount(l, l.billed)); return <fieldset className="invoice"><legend>{l.said}{l.guessed && <span className="tag"> Check this</span>}{l.unsure && <span className="tag"> Check the numbers</span>}</legend>
    {pick ? <ProductPick label="Which product is it?" name={`p${i}`} /> : <p><input type="hidden" name={`p${i}`} value={l.productId} /><b>{l.name}</b>{l.cases && `, ${l.cases} cases`} <button type="button" className="plain" onClick={() => change(true)}>Not this</button></p>}
    <div className="four"><Field label="Charged for" name={`b${i}`} value={typedCount(l, l.billed)} inputMode="decimal" required /><label className={'field' + (short ? ' low' : '')}><span>In the box</span><input name={`g${i}`} value={got} onChange={e => set(e.target.value)} inputMode="decimal" required /></label><Money label="Cost each" name={`c${i}`} value={l.cost} /><Field label="Use by (optional)" name={`d${i}`} type="date" /></div>
    {l.dearer > 0 && <Check name={`x${i}`}>{gbp(l.dearer)} dearer than last time. Ask for the difference back</Check>}<Check name={`s${i}`}>Leave this line out</Check></fieldset>;
}
/** Go through an invoice line by line. */
async function checkInvoice(r) {
  if (!r.lines.length) return ask({ title: 'No products found', pic: 'scanner', ok: 'Close', cancel: null, body: <><p>Nothing in that looked like a product with a price. Try a flatter, brighter photo, or paste the text.</p>{r.words && <Area label="What was read" name="words" value={r.words} rows={6} />}</> });
  const done = await ask({ title: 'Is it all here?', pic: 'van', wide: true, ok: 'Book it in', body: <><p>Count what is in the box. Change "In the box" if anything is missing.</p>{r.lines.map((l, i) => <InvoiceLine key={i} l={l} i={i} />)}<Row><Select label="Supplier" name="supplierId" value={r.supplierId ?? ''} options={[['', 'Not set'], ...S.me.suppliers.map(s => [s.id, s.name])]} /><Field label="Invoice number" name="reference" maxLength="60" /></Row></>,
    save: f => { const lines = r.lines.flatMap((l, i) => { if (f[`s${i}`]) return []; const p = byId(need(f[`p${i}`], `Choose the product for "${l.said}", or leave the line out`)); return [{ productId: p.id, billed: countOf(p, f[`b${i}`], 'Charged for'), got: countOf(p, f[`g${i}`], 'In the box'), cost: pence(f[`c${i}`], 'Cost'), expiresOn: f[`d${i}`] || undefined, claimPrice: !!f[`x${i}`] }]; }); if (!lines.length) throw new Error('Every line has been left out'); return api('/deliveries', { lines, supplierId: Number(f.supplierId) || undefined, reference: f.reference || undefined }); } });
  if (!done) return; await refreshProducts(); toast(done.claim ? `Booked in. ${gbp(done.claim)} to ask back for` : 'Booked in. Everything was right'); refresh(); if (done.warnings.length) await ask({ title: 'Some costs went up', ok: 'Got it', cancel: null, body: <Table heads={['Product', '#Cost was', '#Now', '#Price to keep your profit']} rows={done.warnings.map(w => [w.product, gbp(w.oldCost), gbp(w.newCost), w.suggestedPrice ? gbp(w.suggestedPrice) : ''])} /> });
}
/** After signing in to an accounts package, its page sends the owner back here with a code. */
export async function finishConnect() {
  const q = new URLSearchParams(location.search); if (!q.get('code') || !q.get('state')) return; history.replaceState(null, '', location.pathname + location.hash); // the code is used once and never kept in the address
  try { const r = await api('/accounts/finish', { code: q.get('code'), state: q.get('state'), company: q.get('realmId') ?? undefined }); toast(`Connected${r.label ? ` to ${r.label}` : ''}`); S.view = 'money'; S.tab = 'books'; } catch (e) { toast(e.message); } changed();
}
/** Ask for the PIN of whoever is signed in on this device. */
const askStaff = (title, more, then) => ask({ title, pic: 'people', ok: 'Continue', body: <><p>Only for staff.</p><PinBox label={`${S.me.user.name.split(' ')[0]}’s PIN`} />{more}</>, save: async f => { await api('/own-pin', { pin: f.pin }); await then?.(f); } });

Object.assign(A, {
  /* Money */
  /** Add or change a bill. */
  bill: d => { const b = row(d) ?? {}, c = S.data.d.categories; return ask({ title: b.id ? 'Change bill' : 'Add a bill', pic: 'receipt', body: <><Row><Field label="Who it is from" name="name" value={b.name} required maxLength="80" /><Select label="What it is for" name="category" options={Object.entries(c)} value={b.category} /></Row><Row><Money label="Amount, with VAT" name="amount" value={b.amount} required /><Money label="VAT in it" name="vat" value={b.vat ?? 0} /></Row><Row><Field label="Date on the bill" name="billDate" type="date" value={b.billDate ?? today()} required /><Field label="Pay by" name="dueOn" type="date" value={b.dueOn ?? shiftDate(today(), 14)} required /></Row><Select label="Comes again" name="repeats" value={b.repeats} options={[['none', 'No'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year']]} /></>, save: f => act('/bills', { id: b.id, name: f.name, category: f.category, amount: pence(f.amount), vat: pence(f.vat || '0', 'VAT'), billDate: f.billDate, dueOn: f.dueOn, repeats: f.repeats }, 'Bill saved') }); },
  /** Mark a bill as paid, or not. */
  billPaid: d => act('/bills/pay', { id: Number(d.id), paid: !!d.paid }, d.paid ? 'Marked as paid' : 'Marked as not paid'),
  /** Take a bill off the list. */
  billDrop: async d => { if (await ask({ title: 'Remove this bill?', pic: 'receipt', ok: 'Remove', body: <p>{row(d).name}, {gbp(row(d).amount)}. If it repeats, no more will be made.</p> })) await act('/bills/remove', { id: Number(d.id) }, 'Removed'); },
  /** Say what is in the bank. */
  cashSet: async () => { const s = await now('cash'); return ask({ title: 'In the bank', pic: 'cash', body: <><Row><Field label="Balance (£). Use a minus if overdrawn" name="balance" value={s.balance == null ? '' : (s.balance / 100).toFixed(2)} inputMode="text" required /><Field label="On this day" name="asOf" type="date" value={today()} max={today()} required /></Row><Select label="VAT quarters end in" name="vatMonth" value={String(s.vatMonth)} options={[['0', 'Not VAT registered'], ['1', 'January, April, July, October'], ['2', 'February, May, August, November'], ['3', 'March, June, September, December']]} /></>, save: f => keep('cash', { balance: pence(f.balance, 'Balance', true), asOf: f.asOf, vatMonth: Number(f.vatMonth) }) }); },
  /** Go to the accounts package to agree. */
  booksConnect: async () => { location.href = (await api('/accounts/connect', {})).url; },
  /** Send some days to the accounts package. */
  booksSend: async d => { const r = await api('/accounts/send', { from: d.from, to: d.to }); toast(r.sent ? `${r.sent} day${r.sent === 1 ? '' : 's'} sent` : 'Everything had already been sent'); refresh(); },
  /** Which account each kind of money belongs to. */
  booksCodes: () => { const { accounts, codes } = S.data.d; return ask({ title: 'Account codes', pic: 'chart', body: <><p>Ask your accountant for these. They are the code of each account in Xero, QuickBooks or Sage.</p>{Object.entries(accounts).map(([k, t]) => <Field key={k} label={t} name={k} value={codes[k]} maxLength="20" />)}<Check name="auto" on={codes.auto}>Send every finished day by itself</Check></>, save: f => keep('codes', { ...f, auto: !!f.auto }) }); },

  /* Checks and laws */
  /** Do one of today's checks. */
  check: d => { const i = row(d); return ask({ title: i.name, pic: 'count', ok: 'Save', body: <>{i.kind === 'temperature' ? <Field label={`Temperature in °C (${i.low ?? 'any'} to ${i.high ?? 'any'})`} name="value" inputMode="text" required autoFocus /> : <Choices legend="How is it?" name="ok" value="yes" options={[['yes', 'Fine'], ['no', 'Not right']]} />}<Field label="If it is not right, what did you do about it?" name="note" maxLength="300" /></>, save: async f => { const r = await api('/checks/do', { id: i.id, value: f.value, ok: f.ok === 'yes', note: f.note || undefined }); toast(r.ok ? 'Checked' : 'Written down for the owner'); refresh(); } }); },
  /** Add or change a daily check. */
  checkEdit: d => { const i = row(d) ?? {}; return ask({ title: i.id ? 'Change check' : 'Add a check', pic: 'count', body: <><Field label="What to check" name="name" value={i.name} required maxLength="80" /><Row><Select label="When" name="part" value={i.part} options={[['open', 'Opening'], ['day', 'During the day'], ['close', 'Closing']]} /><Select label="How" name="kind" value={i.kind} options={[['tick', 'Look and tick'], ['temperature', 'Read a temperature']]} /></Row><Row><Field label="Lowest °C" name="low" value={i.low} inputMode="text" /><Field label="Highest °C" name="high" value={i.high} inputMode="text" /></Row>{i.id && <Check name="active" on>Still needed</Check>}</>, save: f => act('/checks', { id: i.id, name: f.name, part: f.part, kind: f.kind, low: f.low, high: f.high, active: i.id ? !!f.active : true }, 'Saved') }); },
  /** Stop a product being sold. */
  recall: async () => { await refreshProducts(); return ask({ title: 'Recall a product', pic: 'warning', ok: 'Stop selling it', body: <><ProductPick /><Field label="Why" name="reason" required maxLength="300" /><p className="muted">Take it off the shelf too. The till refuses it straight away.</p></>, save: f => act('/recalls', { productId: need(f.productId, 'Choose a product'), reason: f.reason }, 'It can no longer be sold') }); },
  /** Let it be sold again. */
  recallEnd: async d => { if (await ask({ title: 'Is it safe to sell again?', pic: 'shield', ok: 'Yes, allow it', body: <p>{row(d).name} will be allowed at every till.</p> })) await act('/recalls/end', { id: Number(d.id) }, 'It can be sold again'); },
  /** Add to somebody's file. */
  staffRecord: () => { const { team, kinds, trainingMonths } = S.data.d, later = new Date(); later.setMonth(later.getMonth() + trainingMonths); return ask({ title: 'Add to the staff file', pic: 'people', body: <><Row><Select label="Who" name="userId" options={team.map(t => [t.id, t.name])} /><Select label="Kind" name="kind" options={Object.entries(kinds)} /></Row><Field label="What it was, such as Age checks refresher" name="name" required maxLength="120" /><Row><Field label="Done on" name="doneOn" type="date" value={today()} max={today()} required /><Field label="Runs out (empty if never)" name="expiresOn" type="date" value={later.toISOString().slice(0, 10)} /></Row><Field label="Note (kept encrypted)" name="note" maxLength="500" /><p className="muted">For right to work, write what you saw and when. Do not type passport numbers.</p></>, save: f => act('/staff-records', { ...f, userId: Number(f.userId), expiresOn: f.expiresOn || undefined, note: f.note || undefined }, 'Added') }); },
  /** Take one entry out. */
  staffRecordDrop: async d => { if (await ask({ title: 'Remove this entry?', pic: 'people', ok: 'Remove', body: <p>{row(d).name}, {row(d).person}</p> })) await act('/staff-records/remove', { id: Number(d.id) }, 'Removed'); },
  /** Tick a law as dealt with. */
  lawDone: d => act('/laws', { id: d.id, done: !!d.done }, d.done ? 'Well done' : 'Back on the list'),

  /* Stock helpers */
  /** Count one product now. */
  countOne: d => { const p = byId(d.id); return ask({ title: `Count ${p.name}`, pic: 'count', ok: 'Save count', body: <Field label={p.soldBy === 'weight' ? 'Kilograms on the shelf and in the back' : 'How many are on the shelf and in the back?'} name="qty" inputMode="decimal" required autoFocus />, save: async f => { const r = await api('/stock/adjust', { productId: p.id, reason: 'count', qty: countOf(p, f.qty) }); toast(r.change ? r.change < 0 ? `${amountOf(p, -r.change)} missing` : `${amountOf(p, r.change)} more than expected` : 'Exactly right'); refresh(); } }); },
  /** Make stickers at a lower price. */
  cut: d => { const r = row(d); return ask({ title: `Reduce ${r.name}`, pic: 'receipt', ok: 'Make stickers', body: <><Row><Money label={`New price, instead of ${gbp(r.price)}`} name="price" value={r.best?.price ?? Math.round(r.price * .75)} required /><Field label="How many" name="qty" type="number" min="1" max={r.qty} value={r.qty} required /></Row><p className="muted">{r.cost > 0 && `You paid ${gbp(r.cost)} each. `}The file has one sticker for each item. Put it over the old barcode.</p></>, save: async f => { const x = await act('/rescue', { batchId: r.id, price: pence(f.price, 'New price'), qty: Number(f.qty) }, 'Ready. Print the stickers'); openFile(`/api/rescue.pdf?id=${x.id}`); await reloadMe(); } }); },
  /** Stop a lower price. */
  cutEnd: async d => { await act('/rescue/end', { id: Number(d.id) }, 'Back to the full price'); await reloadMe(); },
  /** Read an invoice from a photo, a file or pasted text. */
  invoice: async () => { const r = await ask({ title: 'Check an invoice', pic: 'scanner', ok: 'Read it', body: <><label className="field"><span>Photo of the invoice, or a spreadsheet file</span><input type="file" name="file" accept="image/*,.csv,.txt,text/plain,text/csv" /></label><p className="muted">Lay it flat, in good light, and fill the picture. Do one page at a time.</p><Area label="Or paste the text here" name="text" rows={4} /></>, save: async f => { const file = f.file?.size ? f.file : null; if (!file && !f.text.trim()) throw new Error('Choose a photo, or paste the text'); return api('/deliveries/check', file ? /\.(csv|txt)$/i.test(file.name) ? { text: await file.text() } : { photo: await shrink(file) } : { text: f.text }); } }); if (r) await checkInvoice(r); },
  /** See a claim, send it, or say what happened. */
  claim: async d => { const c = row(d), r = await ask({ title: `${gbp(c.amount)} from ${c.supplier ?? 'your supplier'}`, pic: 'van', ok: null, cancel: 'Close', body: <><Area label="The message" name="letter" value={c.letter} rows={9} readOnly /><div className="stack">{c.status === 'open' && c.canEmail && <Pick value="email" look="go">Email it to them</Pick>}<Pick value="copy">Copy the message</Pick>{c.status !== 'credited' && <Pick value="credited">They refunded it</Pick>}{c.status !== 'refused' && <Pick value="refused">They said no</Pick>}</div>{!c.canEmail && <p className="muted">Add the supplier’s email in Edit everything to send it from here.</p>}</> }); if (!r) return; if (r === 'copy') { await navigator.clipboard.writeText(c.letter); if (c.status === 'open') await api('/claims', { id: c.id, status: 'sent' }); toast('Copied'); return refresh(); } await act('/claims', r === 'email' ? { id: c.id, status: 'sent', email: true } : { id: c.id, status: r }, r === 'email' ? 'On its way' : 'Saved'); },
  /** Type the day's newspapers. */
  papers: () => { const { day, list } = S.data.d; return ask({ title: 'Newspapers', pic: 'receipt', wide: true, body: <Table whole heads={['Paper', 'Came', 'Sent back']} rows={list.map(p => [<>{p.name}<br /><span className="muted">{p.sold} sold, {p.stock} here</span></>, <input name={`d${p.id}`} type="number" min="0" defaultValue={p.delivered} aria-label={`${p.name}, came`} />, <input name={`r${p.id}`} type="number" min="0" defaultValue={p.returned} aria-label={`${p.name}, sent back`} />])} />, save: f => act('/papers', { day, lines: list.map(p => ({ productId: p.id, delivered: Number(f[`d${p.id}`]) || 0, returned: Number(f[`r${p.id}`]) || 0 })) }, 'Newspapers saved') }); },
  /** Somebody asked for something the shop does not have. */
  asked: () => ask({ title: 'What did they ask for?', pic: 'people', ok: 'Write it down', body: <Field label="Product" name="name" required maxLength="60" autoFocus autoComplete="off" />, save: async f => { const r = await api('/asks', { name: f.name }); toast(r.stocked ? `You do sell ${r.stocked}` : `${r.name}: asked for ${r.times} time${r.times === 1 ? '' : 's'} lately`); if (S.view === 'helpers') refresh(); } }),
  /** Take it off the list. */
  askDone: d => act('/asks/done', { name: d.name }, 'Removed'),
  /** Start selling it. */
  stockIt: async d => { if (await A.product({ name: d.name })) await A.askDone(d); },

  /* Online orders */
  /** Copy a web address. */
  copyLink: async d => { await navigator.clipboard.writeText(d.link); toast('Copied. Paste it in a message, or on your website'); },
  /** Accept an order, or say it is ready. */
  orderState: d => act('/web-orders/change', { id: d.id, status: d.status }, d.status === 'ready' ? 'The customer can see it is ready' : 'Accepted'),
  /** Say no, with a reason the customer sees. */
  orderRefuse: d => ask({ title: 'Refuse this order?', pic: 'refuse', ok: 'Refuse it', body: <Field label="Why? The customer will see this" name="why" value="Sorry, we have run out" required maxLength="120" />, save: f => act('/web-orders/change', { id: d.id, status: 'refused', why: f.why }, 'Refused') }),
  /** Put an order in the till's basket to take payment. */
  orderSell: async d => { if (S.basket.length) return toast('Finish or park the sale on the till first'); const o = row(d), miss = o.lines.filter(l => !l.productId || !byId(l.productId)); S.order = { id: o.id, from: o.from, ref: o.ref, name: o.name, paid: o.paid }; S.age = null; S.basket = o.lines.filter(l => byId(l.productId)).map(l => ({ productId: l.productId, name: byId(l.productId).name, price: byId(l.productId).price, qty: l.qty })); basketChanged(); await A.go({ view: 'till' }); if (miss.length) toast(`Add by hand: ${miss.map(l => `${l.qty} x ${l.name}`).join(', ')}`); },
  /** Put the order back. */
  noOrder: () => { if (canChange()) { S.order = null; S.basket = []; S.age = null; basketChanged(); } },
  /** The order page. */
  webSet: async () => { const [w, o] = await Promise.all([now('web'), api('/web-orders')]); return ask({ title: 'Your order page', pic: 'basket', body: <><p>Customers choose what they want on their phone, then pay and collect at the till. Tobacco, vapes and weighed goods are left out. ID is checked when they collect.</p><Check name="on" on={w.on}>Take orders</Check><Field label={`Address: ${location.host}/#order=`} name="slug" value={o.slug ?? S.me.shop.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)} pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" title="Letters, numbers and dashes" required /><Row><Field label="Minutes to get one ready" name="minutes" type="number" min="1" max="1440" value={w.minutes} required /><Money label="Smallest order" name="least" value={w.least} /></Row><Field label="Words at the top (optional)" name="about" value={w.about} maxLength="300" /></>, save: f => keep('web', { on: !!f.on, slug: f.slug, minutes: Number(f.minutes), least: pence(f.least || '0', 'Smallest order'), about: f.about }) }); },
  /** Allow self-checkout. */
  kioskSet: async () => { const s = await now('kiosk'); return ask({ title: 'Self-checkout', pic: 'till', body: <><p>Any tablet or till can become a self-checkout. Staff start it from the till, and only their PIN closes it. It takes linked card payments only, and calls staff for age checks.</p><Check name="on" on={s.on}>Allow self-checkout in this shop</Check>{!S.me.shop.linkedCard && <p className="bad">Connect a card machine first. A separate machine cannot be used here.</p>}<p className="muted">Lock the device to this app as well: Guided Access on an iPad, or screen pinning on Android.</p></>, save: f => keep('kiosk', { on: !!f.on }) }); },
  /** How to tell a delivery app where to send orders. */
  hookHelp: () => ask({ title: 'Address for delivery apps', pic: 'van', ok: null, cancel: 'Close', body: <><ol><li>Press "Make a key" under Other systems, and tick "Send in customer orders".</li><li>Give the app this address, with your key at the end:</li></ol><p className="key">{location.origin}/api/hooks/uber/YOUR-KEY<br />{location.origin}/api/hooks/deliveroo/YOUR-KEY<br />{location.origin}/api/hooks/justeat/YOUR-KEY</p><p>Then fill in the details the app gives you. Each company must approve your shop first.</p></> }),

  /* Tabs, deposits and help */
  /** Whether customers may pay later. */
  tabsSet: async () => { const s = await now('tabs'); return ask({ title: 'Tabs', pic: 'people', body: <><Check name="on" on={s.on}>Let customers pay later</Check><Money label="Most a new customer can owe" name="most" value={s.most} required /><p className="muted">Do not charge interest or fees, and ask for the money within 12 months. Otherwise you may need permission to lend.</p></>, save: f => keep('tabs', { on: !!f.on, most: pence(f.most) }) }); },
  /** Open a tab, or change one. */
  tabEdit: d => { const t = row(d) ?? {}; return ask({ title: t.id ? 'Change tab' : 'Open a tab', pic: 'people', body: <><Row><Field label="Name" name="name" value={t.name} required maxLength="80" autoComplete="off" /><Field label="Phone (optional)" name="phone" value={t.phone} type="tel" maxLength="30" autoComplete="off" /></Row><Money label="Most they can owe" name="most" value={t.most ?? S.data.d.most} required />{t.id && <Check name="active" on={t.active}>They can still use it</Check>}{t.balance > 0 && S.me.user.role === 'owner' && <p><button type="button" className="plain" onClick={() => { document.querySelector('[data-close]').click(); setTimeout(() => A.tabOff({ id: t.id }), 50); }}>They will never pay. Give up on {gbp(t.balance)}</button></p>}</>, save: f => act('/tabs', { id: t.id, name: f.name, phone: f.phone || undefined, most: pence(f.most), active: t.id ? !!f.active : true }, 'Saved') }); },
  /** Give up on what is owed. */
  tabOff: d => { const t = row(d); return ask({ title: `Give up on ${gbp(t.balance)}?`, pic: 'warning', ok: 'Give up on it', body: <><p>{t.name} will owe nothing. It stays in your records as a loss.</p><Check name="sure">I am sure</Check></>, save: f => act('/tabs/write-off', { id: t.id, sure: !!f.sure }, 'Written off') }); },
  /** What happened on one tab. */
  tabStory: async d => { const t = row(d), W = { bought: 'Bought', paid: 'Paid', refund: 'Refund', written_off: 'Given up' }, rows = await api(`/tabs/history?id=${t.id}`); await ask({ title: t.name, pic: 'people', ok: null, cancel: 'Close', body: <Table heads={['When', 'What', '#Amount', 'Who']} rows={rows.map(r => [when(r.at), W[r.reason], gbp(r.amount), r.name])} none="Nothing yet." /> }); },
  /** Take money off somebody's tab. */
  tabPay: async () => { if (!canChange()) return; const list = (await api('/tabs')).list.filter(t => t.balance > 0); if (!list.length) return toast('Nobody owes anything'); return ask({ title: 'Pay off a tab', pic: 'cash', ok: 'Add to basket', body: <><Select label="Who is paying?" name="tab" options={list.map(t => [t.id, `${t.name}, owes ${gbp(t.balance)}`])} /><Money label="How much" name="amount" required /></>, save: async f => { const t = list.find(x => x.id === Number(f.tab)), amount = pence(f.amount); if (!amount || amount > t.balance) throw new Error(`They owe ${gbp(t.balance)}`); if (S.basket.some(l => l.tabId === t.id)) throw new Error('That is already in the basket'); addLine({ extra: 'tab', tabId: t.id, name: `Paid off a tab: ${t.name}`, price: amount }); } }); },
  /** Empty containers handed back. */
  bottles: () => { if (!canChange()) return; const D = S.me.rules.deposit; return ask({ title: 'Bottles and cans back', pic: 'basket', ok: 'Add to basket', body: <><Field label="How many containers?" name="count" type="number" min="1" max={D.mostBack} required autoFocus /><p>{gbp(D.pence)} each. Take only ones with the deposit mark, empty and not crushed.</p></>, save: async f => { const count = Number(f.count); addLine({ extra: 'returns', count, name: `Containers returned x ${count}`, price: -count * D.pence }); } }); },
  /** Whether the shop takes containers back. */
  depositSet: async () => { const s = await now('deposit'); return ask({ title: 'Bottle deposits', pic: 'basket', body: <><p>The till adds the deposit by itself from the legal date. Every shop has to charge it.</p><Check name="returns" on={s.returns}>We take empty containers back</Check><Money label="What you are paid for every 100 containers" name="fee" value={s.fee} /></>, save: f => keep('deposit', { returns: !!f.returns, fee: pence(f.fee || '0', 'Fee') }) }); },
  /** Choose a PIN that quietly calls for help. */
  helpPin: () => ask({ title: 'Silent help PIN', pic: 'phone', body: <><p>If somebody threatens you, type this number where a PIN goes, or in the scan box, and press Enter. The till looks normal. Owners and managers are told at once.</p><p><b>It does not call the police.</b> If you can, call 999. If you cannot speak, press 55 when asked.</p><PinBox label="Help PIN, different from your usual one (empty to remove it)" required={false} /><PasswordBox /></>, save: async f => { await api('/help-pin', { pin: f.pin || undefined, password: f.password }); toast(f.pin ? 'Help PIN saved. Tell nobody but your team' : 'Help PIN removed'); } }),

  /* Self-checkout */
  /** Hand this device to customers. */
  kioskStart: async () => { if (S.basket.length) return toast('Finish this sale first'); if (await askStaff('Start self-checkout', null, async f => { await api('/switch', { userId: S.me.user.id, pin: f.pin }); await reloadMe(); })) { S.kiosk = true; memory.set('kiosk', true); S.find = ''; changed(); } },
  /** Take it back. */
  kioskEnd: async () => { if (S.attempt) return toast('Finish the card payment first'); if (await askStaff('Close self-checkout')) { S.kiosk = false; memory.drop('kiosk'); S.basket = []; S.age = null; basketChanged(); } },
  /** A customer needs somebody. */
  kioskHelp: () => ask({ title: 'Help is coming', pic: 'people', ok: 'Carry on', cancel: null, body: <p>Please wait here. A member of staff will see this screen.</p> }),
  /** Staff check a customer's age on the self-checkout. */
  kioskAge: async () => { const R = S.me.rules.age, rules = [...new Set(S.basket.map(ruleOf))].filter(r => R[r]?.minimum); let age; if (await askStaff('Check their age', <><p>Look at the customer. If they look under {S.me.rules.looksOver}, ask for ID and type the date of birth.</p><Field label={`Date of birth (leave empty if clearly ${S.me.rules.looksOver} or over)`} name="dob" type="date" /></>, f => { if (f.dob && !rules.every(r => oldEnough(R[r], f.dob, today()))) throw new Error('Not old enough. Refuse the sale.'); age = f.dob ? { method: 'id', dob: f.dob } : { method: 'looks25' }; })) { S.age = age; changed(); } },

  /* Neighbours */
  /** Start a group. */
  groupMake: async () => { const r = await ask({ title: 'Start a group', pic: 'people', ok: 'Start it', body: <><Field label="Group name, such as High Street shops" name="name" required maxLength="60" /><Field label="How the others can reach you" name="contact" required maxLength="120" /></>, save: f => api('/groups', f) }); if (r) { await ask({ title: 'Share this code', pic: 'people', ok: 'I have saved it', cancel: null, body: <><p>Anybody with this code can join, so give it only to shops you trust. It is shown once.</p><p className="key">{r.code}</p></> }); refresh(); } },
  /** Join one. */
  groupJoin: () => ask({ title: 'Join a group', pic: 'people', ok: 'Join', body: <><Field label="Code" name="code" required maxLength="30" autoComplete="off" /><Field label="How the others can reach you" name="contact" required maxLength="120" /><p className="muted">They will see your shop’s name, this contact and what you post. Nothing else.</p></>, save: f => act('/groups/join', f, 'You have joined') }),
  /** Leave one. */
  groupLeave: async d => { if (await ask({ title: 'Leave this group?', pic: 'people', ok: 'Leave', body: <p>Anything you posted there is closed.</p> })) await act('/groups/leave', { id: Number(d.id) }, 'You have left'); },
  /** Offer something, or order together. */
  groupPost: d => ask({ title: d.kind === 'spare' ? 'Offer spare stock' : 'Order together', pic: 'van', ok: 'Post it', body: <>{d.kind === 'spare' ? <ProductPick /> : <Field label="What to order, such as Cola 24 pack" name="name" required maxLength="80" />}<Row><Field label={d.kind === 'spare' ? 'How many to give' : 'How many the supplier needs in all'} name="qty" type="number" min="1" required /><Money label="Price each" name="price" required /></Row><Row><Field label="Until" name="until" type="date" value={shiftDate(today(), 7)} min={today()} required /><Field label="Note (optional)" name="note" maxLength="200" /></Row><p className="muted">Pay each other directly, and give each other a receipt. Stokzo does not move the money.</p></>, save: f => act('/groups/post', { circleId: Number(d.circle), kind: d.kind, productId: d.kind === 'spare' ? need(f.productId, 'Choose a product') : undefined, name: f.name, qty: Number(f.qty), price: pence(f.price, 'Price'), until: f.until, note: f.note || undefined }, 'Posted') }),
  /** Ask for some. */
  groupReply: d => ask({ title: 'How many do you want?', pic: 'van', ok: 'Tell them', body: <Field label="How many" name="qty" type="number" min="1" required autoFocus />, save: f => act('/groups/reply', { postId: Number(d.post), qty: Number(f.qty) }, 'They can see it now') }),
  /** Answer a shop that asked. */
  groupAnswer: d => act('/groups/answer', { postId: Number(d.post), shopId: Number(d.shop), status: d.status }, d.status === 'done' ? 'Done, and taken out of your stock' : 'Saved'),
  /** Close something you posted. */
  groupClose: d => act('/groups/close', { id: Number(d.id) }, 'Closed'),
});
