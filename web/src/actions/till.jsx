// Everything the till's buttons do: selling, payment, age checks, refunds, shifts and the drawer.
import { useEffect, useRef, useState } from 'react';
import { oldEnough, withinHours, validBarcode, barcodeForms, weighTotal } from '../../../shared/rules.js';
import { A } from '../lib/actions.js';
import { api, online, refreshProducts } from '../lib/api.js';
import { hasScale, weigh } from '../lib/scale.js';
import { S, amountOf, byId, cat, changed, countOf, memory, toast, today, undoable } from '../lib/store.js';
import { gbp, pence, pounds, uuid, when } from '../lib/format.js';
import { add, addLine, basketChanged, canChange, depositNow, pointsNow, ruleOf, saleBody, scan, total } from '../lib/basket.js';
import { restCustomer, tellCustomer } from '../lib/facing.js';
import { deliver } from '../lib/printer.js';
import { Qr } from '../screens/Facing.jsx';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Approver, Buttons, Check, Choices, Field, Money, NameBox, PAGE, Pager, PinBox, Row, Select, Table } from '../ui/controls.jsx';

/** Sell something that will not scan. If what they type is already on the system, they can pick it instead. */
const manual = async ({ barcode = '', name = '', misread } = {}) => {
  if (!canChange()) return;
  const r = await ask({ title: 'Sell without a scan', ok: 'Add to basket',
    body: <>{barcode && <p>{misread ? `The number ${barcode} looks misread. Check it, or carry on below.` : `${barcode} is not on the system yet. The owner can match it later.`}</p>}
      <Choices legend="What is it?" name="categoryId" options={S.me.categories.map(c => [c.id, c.name])} /><Money label="Price each" name="price" required />
      <Choices legend="Why can’t it scan?" name="reason" options={Object.entries(S.me.rules.reasons)} value={barcode ? 'not_found' : null} />
      <Row><NameBox label="Name (optional)" name="name" value={name} already /><Field label="Number under barcode (optional)" name="barcode" value={barcode} inputMode="numeric" maxLength="14" /></Row><Field label="Note (needed for Other)" name="note" maxLength="200" /></>,
    save: async d => {
      if (!d.price) throw new Error('Enter a price');
      const price = pence(d.price, 'Price'); if (!price) throw new Error('Enter a price');
      if (d.reason === 'other' && !d.note.trim()) throw new Error('Add a short note');
      const code = d.barcode.trim(), known = code && S.products.find(p => p.codes.some(c => barcodeForms(code).includes(c)));
      if (known && d.reason !== 'price_differs') { add(known); toast(`Found it: ${known.name}`); return; }
      if (!S.basket.length) S.age = null;
      S.basket.push({ manual: true, categoryId: Number(d.categoryId), price, qty: 1, reason: d.reason, name: d.name.trim() || cat(d.categoryId).name, note: d.note.trim() || null, barcode: validBarcode(code) ? code : null });
      S.last = S.basket.at(-1); S.find = ''; basketChanged();
    } });
  if (String(r).startsWith('p:')) add(byId(r.slice(2)));
};
/** Record a refused sale. */
const refuse = async () => {
  const kinds = [...new Set(S.basket.filter(l => !l.extra).map(l => cat(l.manual ? l.categoryId : byId(l.productId)?.categoryId)?.name))].join(', ');
  await ask({ title: 'Refuse sale', ok: 'Record refusal', body: <><Choices legend="Why?" name="why" options={['No ID', 'Under age', 'Fake ID', 'Buying for someone under age', 'Drunk', 'Abusive'].map(x => [x, x])} /><Field label="Note (optional)" name="note" maxLength="300" /></>,
    save: async d => { await api('/log', { kind: 'refusal', detail: d.why + (kinds ? `: ${kinds}` : ''), note: d.note }); if (!S.attempt) { S.basket = []; S.age = null; basketChanged(); } toast('Refusal recorded'); } });
};
/** Ask for an age check when the basket needs one. */
async function ageCheck() {
  const R = S.me.rules.age, rules = [...new Set(S.basket.map(ruleOf))].filter(r => R[r]?.minimum), over = S.me.rules.looksOver;
  // An ID that was fine for beer may not be fine for tobacco added afterwards.
  if (S.age?.method === 'id' && !rules.every(x => oldEnough(R[x], S.age.dob, today()))) S.age = null;
  if (!rules.length || S.age) return true; if (S.kiosk) { toast('A member of staff needs to check your age'); return false; }
  if (rules.some(x => R[x].hours) && !withinHours(S.me.shop.alcoholFrom, S.me.shop.alcoholTo, new Date().toLocaleTimeString('en-GB', { timeZone: S.me.shop.timezone, hour: '2-digit', minute: '2-digit' }))) { toast(`Alcohol can only be sold from ${S.me.shop.alcoholFrom} to ${S.me.shop.alcoholTo}`); return false; }
  tellCustomer({ stage: 'age' }); const born = rules.map(x => R[x]).find(x => x.neverBornFrom && today() >= x.neverFrom)?.neverBornFrom;
  const r = await ask({ title: 'The till needs an age check', ok: 'Check date of birth', cancel: 'Back',
    body: <><p>{born && `Something here cannot be sold to anyone born on or after ${new Date(born).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. `}If they look under {over}, ask for ID.</p><div className="stack"><Pick value="looks25">Clearly {over} or over</Pick>{S.online && rules.every(x => S.me.shop.digital.includes(x)) && <Pick value="digital">They have a digital ID</Pick>}<Pick value="refuse" look="stop">No ID, refuse sale</Pick></div><Field label="Date of birth on their ID" name="dob" type="date" required /><p className="muted">The date is checked, then forgotten.</p></>,
    save: async d => { if (!rules.every(x => oldEnough(R[x], d.dob, today()))) throw new Error('Not old enough. Refuse the sale.'); return { method: 'id', dob: d.dob }; } });
  if (!r) return false; if (r === 'digital') { if (!(S.age = await digitalCheck(rules))) return false; return true; }
  if (r === 'refuse') { await refuse(); return false; }
  S.age = r === 'looks25' ? { method: 'looks25' } : r; return true;
}
/** The customer proves their age with their phone. The registered service decides, never the person serving. */
async function digitalCheck(rules) {
  const c = await api('/id-check', { rules }); tellCustomer({ stage: 'id', link: c.link }); let over = false; const watch = (async () => { for (let i = 0; i < c.minutes * 30 && !over; i++) { await new Promise(r => setTimeout(r, 2000)); if (over) return; const r = await api(`/id-check?id=${c.id}`).catch(() => null); if (r && r.status !== 'waiting') { document.querySelector(`[data-digital=${r.status === 'passed' ? 'yes' : 'no'}]`)?.click(); return; } } })();
  const r = await ask({ title: 'Digital proof of age', pic: 'id', ok: null, body: <><p>Ask the customer to scan this with their digital ID app. It is on their own screen too. You will hear back by itself.</p><Qr text={c.link} label="Code to prove an age" /><p className="muted">Do not accept a picture on their phone. By law only this check counts.</p><span hidden><Pick value="yes" data-digital="yes">Passed</Pick><Pick value="no" data-digital="no">Not passed</Pick></span></> }); over = true; await watch;
  if (r === 'yes') { toast('Old enough'); return { method: 'digital', check: c.id }; } if (r === 'no') toast('That did not prove their age. Ask for a card or passport.'); return null;
}
/** Ask a manager to approve with their PIN. */
const askApprover = why => ask({ title: 'Manager approval', ok: 'Approve', body: <><p>{why}</p><Approver label="Who is approving?" /></>, save: async d => ({ userId: Number(d.userId), pin: d.pin }) });
/** Count the drawer and start a shift. */
const startShift = () => ask({ title: 'Start shift', ok: 'Start shift', body: <><p>Count the cash in the drawer before you start.</p><Money label="Cash in the drawer" name="float" required /></>,
  save: async d => { const float = pence(d.float), r = await api('/shift/open', { float }); S.me.shift = { id: r.id }; memory.set('cache', { me: S.me, products: S.products }); changed(); } });

/** Take payment, checking everything first. */
async function pay(how) {
  if (S.busy || !S.basket.length) return;
  if (!S.online && !S.attempt && (['gift', 'tab', 'app'].includes(how) || S.basket.some(l => l.extra === 'tab') || S.basket.some(l => l.extra === 'gift') || pointsNow().points)) return toast('Gift cards, tabs, points and app orders need a connection');
  S.busy = true;
  try {
    if (!S.me.shift && !(await startShift())) return;
    if (!(await ageCheck())) return;
    // Check everything before touching the card machine.
    if (S.online && !S.attempt) {
      try {
        const c = await api('/sales/check', { ...saleBody(), age: S.age, approver: S.approver });
        if (c.due !== total()) { await refreshProducts(); toast('A price has changed. Check the new total.'); return; }
      } catch (e) {
        if (e.code === 'over_limit') { if (!(S.approver = await askApprover(e.message))) return; S.busy = false; return pay(how); }
        if (!e.offline) throw e;
      }
    }
    S.saleId ??= uuid();
    const due = total(); let payments;
    if (due < 0) { if (!await ask({ title: 'Pay the customer', pic: 'cash', ok: 'I have paid them', body: <><p>More is going out than coming in. Give the customer:</p><div className="big">{gbp(-due)}</div></> })) return; payments = [{ method: 'cash', amount: due }]; }
    else if (how === 'app') payments = [{ method: 'app', amount: due }];
    else if (how === 'gift' || how === 'tab') { const g = await (how === 'tab' ? takeTab() : takeGift()); if (!g) return; payments = [g]; const rest = due - g.amount; if (rest > 0) { const next = await ask({ title: `${gbp(rest)} left to pay`, pic: 'cash', ok: null, body: <div className="stack"><Pick value="cash" look="go">Cash</Pick><Pick value="card">Card</Pick></div> }); if (!next) return; if (next === 'cash') { const c = await takeCash(rest); if (!c) return; payments.push(...c); } } }
    else if (how === 'cash') { payments = await takeCash(due); if (!payments) return; } else payments = [];
    const left = due - payments.reduce((t, p) => t + p.amount, 0);
    if (left > 0) { const c = await takeCard(left); if (!c) return; payments.push(c); }
    await finish({ id: S.saleId, ...saleBody(), age: S.age, payments }, payments);
  } catch (e) { toast(e.message); } finally { S.busy = false; changed(); if (S.basket.length) restCustomer(); }
}
/** The box for cash given, with the likely notes and the change. */
function CashGiven({ due }) {
  const [text, setText] = useState(pounds(due)), box = useRef(null); useEffect(() => box.current.select(), []);
  let g = null; try { g = pence(text); } catch { /* still typing */ } useEffect(() => { tellCustomer({ stage: 'cash', due, ...(g != null && g !== due ? { given: g } : {}) }); }, [g]);
  return <><div className="big">{gbp(due)}</div><label className="field"><span>Cash given (£)</span><input ref={box} name="given" value={text} onChange={e => setText(e.target.value)} inputMode="decimal" autoComplete="off" required /></label>
    <Buttons>{[...new Set([due, Math.ceil(due / 500) * 500, Math.ceil(due / 1000) * 1000, Math.ceil(due / 2000) * 2000, 5000])].filter(n => n >= due).slice(0, 5).map(n => <button type="button" key={n} data-note={n} onClick={() => setText(pounds(n))}>{gbp(n)}</button>)}</Buttons>
    <p id="change" aria-live="polite">{g == null ? 'Type an amount like 20.00' : g > due ? `Change to give: ${gbp(g - due)}` : g < due ? `${gbp(due - g)} left to pay by card` : 'No change to give'}</p><p className="muted">Paying part in cash? Type the cash they gave. The rest goes on a card.</p></>;
}
/** What a gift card or a tab may pay for: the goods and their deposits, never lottery or services. */
const goodsDue = () => S.basket.reduce((t, l) => t + (l.extra ? 0 : l.total), 0) - pointsNow().pence + depositNow();
/** Put the goods on somebody's tab, as far as their limit allows. */
async function takeTab() {
  const goods = goodsDue(); if (goods <= 0) { toast('A tab cannot pay for this'); return null; } const { list } = await api('/tabs'); if (!list.length) { toast('Nobody has a tab yet. A manager can open one in Customers.'); return null; }
  return ask({ title: 'Put it on a tab', pic: 'people', ok: 'Put it on their tab', body: <Select label="Whose tab?" name="tab" options={list.map(t => [t.id, `${t.name}, owes ${gbp(t.balance)} of ${gbp(t.most)}`])} />, save: async d => { const t = list.find(x => x.id === Number(d.tab)), left = t.most - t.balance; if (left <= 0) throw new Error(`${t.name} has reached their limit`); return { method: 'tab', tabId: t.id, amount: Math.min(left, goods) }; } });
}
/** Take money off a gift card. It can pay for goods, but not for lottery, services or another gift card. */
async function takeGift() {
  const goods = goodsDue(); if (goods <= 0) { toast('A gift card cannot pay for this'); return null; }
  return ask({ title: 'Pay with a gift card', pic: 'card', ok: 'Use it', body: <><p>Scan the card, or type the number on it. Whatever it does not cover can be paid another way.</p><Field label="Gift card number" name="code" required autoComplete="off" autoFocus /></>,
    save: async d => { const g = await api('/gifts/check', { code: d.code }); if (!g.sold || g.problem) throw new Error(g.problem ?? 'That gift card has not been sold yet'); if (!g.balance) throw new Error('There is nothing left on this gift card'); return { method: 'gift', code: d.code, amount: Math.min(g.balance, goods) }; } });
}
/** Ask for the cash given. */
const takeCash = due => ask({ title: 'Cash', ok: 'Take cash', body: <CashGiven due={due} />, save: async d => { const g = pence(d.given, 'Cash given'); if (!g && due) throw new Error('Enter the cash given'); return [{ method: 'cash', amount: Math.min(g, due), tendered: g }]; } });
/** Take a card payment, and never guess when the result is unclear. */
async function takeCard(amount) {
  if (S.kiosk && !S.attempt && !(S.online && S.me.shop.linkedCard)) { toast('The card machine is not ready. Please ask a member of staff.'); return null; } // a customer can never say that a payment went through
  tellCustomer({ stage: 'card', due: amount }); const separate = async why => (await ask({ title: 'Separate card machine', ok: 'Machine says approved', cancel: 'Not approved', body: <><p>{why}Enter this amount on the card machine:</p><div className="big">{gbp(amount)}</div></> })) && { method: 'card_unlinked', amount };
  if (!S.me.shop.linkedCard) return separate('');
  if (!S.online && !S.attempt) return separate('The linked card machine needs a connection. ');
  S.attempt ??= { id: uuid(), amount };
  toast('Ask the customer to tap or insert their card');
  let status, message, wants;
  try { ({ status, message, ask: wants } = await api('/card', S.attempt)); } catch (e) { if (!e.offline) { S.attempt = null; throw e; } status = 'unknown'; }
  while (!['approved', 'declined'].includes(status)) {
    tellCustomer({ stage: 'wait' }); if (wants === 'signature') { // a few foreign cards still need a signed slip
      const ok = await ask({ title: 'Check the signature', pic: 'card', ok: 'It matches', cancel: null, body: <><p>The card machine has printed a slip. Ask the customer to sign it, then compare it with the back of their card.</p><Pick value="no" look="stop">It does not match</Pick>{S.kiosk && <PinBox label="Only for staff. Your PIN" />}</>, save: async f => { if (S.kiosk) await api('/own-pin', { pin: f.pin }); return 'yes'; } });
      try { ({ status, message, ask: wants } = await api(`/card/${S.attempt.id}/signature`, { accepted: ok !== 'no' })); } catch (e) { wants = null; toast(e.message); }
      continue;
    }
    const r = await ask({ title: 'Did the card payment go through?', ok: 'Check again', cancel: null, body: <><p>The result for {gbp(amount)} is not clear. Look at the card machine before taking another payment, so the customer is not charged twice.</p><Pick value="no" look="stop">Cancel this payment</Pick></> });
    // Cancelling is confirmed by the card company, so the customer can never be charged for it later.
    try { ({ status, message, ask: wants } = r === 'no' ? await api(`/card/${S.attempt.id}/cancel`, {}) : await api('/card/' + S.attempt.id)); if (message) toast(message); } catch (e) { toast(e.message); }
  }
  if (status === 'declined') { S.attempt = null; tellCustomer({ stage: 'declined' }); toast(message ?? 'Card not approved. Try another card or take cash.'); return null; }
  return { method: 'card', amount, attemptId: S.attempt.id };
}
let soldTimer;
/** Tell the person at the till that it worked, and any change to give. */
function sold(head, note) { S.sold = { head, note, key: Date.now() }; changed(); clearTimeout(soldTimer); soldTimer = setTimeout(() => { S.sold = null; changed(); }, 4200); }
/** Record the sale, or keep it safe on this till. */
async function finish(sale, payments) {
  let done = null, offline = !S.online; const member = S.customer, out = Math.max(0, -payments.reduce((t, p) => t + p.amount, 0)), change = payments.reduce((t, p) => t + (p.method === 'cash' ? (p.tendered ?? p.amount) - p.amount : 0), 0);
  if (S.online) {
    try { done = await api('/sales', { ...sale, approver: S.approver }); } catch (e) {
      if (!e.offline && !S.attempt && !payments.some(p => p.method === 'card_unlinked')) throw e;
      offline = true; // paid by card, or the connection dropped: keep the sale safe and send it again
    }
  }
  if (offline) {
    S.queue.push({ ...sale, age: sale.age?.method === 'id' ? { method: 'id_checked' } : sale.age, offline: true, // a date of birth is never saved
      createdAt: new Date().toISOString(), soldBy: S.me.user.id });
    if (!memory.set('queue', S.queue)) await ask({ title: 'Write this sale down', body: <p>This device could not save it. Total: {gbp(total())}</p>, ok: 'I have written it down', cancel: null });
  }
  const savedNow = S.basket.reduce((t, l) => t + (l.extra || l.grams || l.reductionId ? 0 : (byId(l.productId)?.price ?? l.price) * l.qty - l.total), 0) + pointsNow().pence, receipt = S.receipt; S.receipt = S.asked = null; for (const l of S.basket) { const p = byId(l.productId); if (p) p.stock -= l.grams ?? l.qty; }
  S.basket = []; S.customer = S.order = null; S.usePoints = false; S.age = S.attempt = S.saleId = S.approver = null; memory.set('basket', S.basket); changed();
  const cash = payments.some(p => p.method === 'cash'), how = offline ? ` Saved on this till.${cash ? ' Open the drawer with its key.' : ''}` : done && !done.printer && cash ? ' Open the drawer by hand.' : '';
  tellCustomer({ stage: 'done', change, savedNow, pointsNow: done?.points ?? null, receipt: receipt?.how === 'email' && done ? 'email' : null }); setTimeout(() => { if (!S.basket.length) tellCustomer(); }, 9000); if (receipt?.how === 'email' && done) api(`/sales/${sale.id}/email`, { email: receipt.email }).catch(e => toast(e.message));
  if (out) sold(gbp(out), `Give this to the customer.${how}`); else if (change) sold(gbp(change), `Sold. Give this change.${how}`); else sold('Sold', how.trim() || (cash ? 'Exact cash' : payments.some(p => p.method === 'gift') ? 'Paid with a gift card' : payments.some(p => p.method === 'tab') ? 'On their tab' : payments.some(p => p.method === 'app') ? 'Paid in the app' : 'Paid by card'));
  if (done) { undoable.offer(() => oneSale(sale.id, true), S.me.shop.emailReceipts && !member?.receipts && receipt?.how !== 'email' ? ['Email it', () => emailIt(sale.id, member?.email)] : null); toast(`Sale of ${gbp(done.paid)} saved${member && done.points != null ? `. ${member.name} has ${done.points} points` : ''}`); }
  watchPrint(done?.printJob, cash);
}
/** If the printer did not do its job, say so while the customer is still there. */
export async function watchPrint(job, cash) {
  if (!job) return; await deliver(job);
  for (const ms of [2000, 4000]) {
    await new Promise(x => setTimeout(x, ms));
    const j = await api('/print/' + job).catch(() => null);
    if (!j || j.status === 'printed') return;
    if (j.status === 'failed' || ms === 4000) { if (S.undo || S.also) undoable.offer(S.undo, S.also); return toast(`${cash ? 'The drawer or receipt did not work. Open the drawer with its key.' : 'The receipt did not print.'}${j.error ? ` (${j.error})` : ''}`); } // the buttons of a newer message are kept
  }
}
let syncing = false;
/** Send sales made while offline. */
export async function sync() {
  if (syncing || !S.me) return; syncing = true;
  try {
    for (const q of [...S.queue]) {
      try { await api('/sales', q); S.queue = S.queue.filter(x => x.id !== q.id); }
      catch (e) { if (e.offline || e.status === 401 || e.status >= 500) break; q.error = e.message; }
      memory.set('queue', S.queue);
    }
  } finally { syncing = false; changed(); }
}
online.again = sync;

/** The camera, looking for a barcode until it finds one. */
function Camera({ found }) {
  const video = useRef(null), [bad, setBad] = useState('');
  useEffect(() => {
    let live = true, stream;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); if (!live) return; video.current.srcObject = stream; await video.current.play();
        const eye = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'qr_code', 'data_matrix'] });
        while (live) { const [b] = await eye.detect(video.current).catch(() => []); if (b && live) return found(b.rawValue); await new Promise(x => setTimeout(x, 150)); }
      } catch { if (live) setBad('The camera is not available. Type the number under the barcode.'); }
    })();
    return () => { live = false; stream?.getTracks().forEach(t => t.stop()); };
  }, []);
  return bad ? <p className="bad">{bad}</p> : <video ref={video} playsInline muted />;
}
/** Lets the camera answer the pop-up by itself. */
const CameraPick = () => { const go = useRef(null); return <><Camera found={v => { S.seen = v; go.current.click(); }} /><Pick value="seen" ref={go} hidden>Found</Pick></>; };

/** One sale from the list, with a refund form for whatever has not come back yet. */
async function oneSale(id, all) {
  const r = await api('/sales/' + id), can = r.sale.kind === 'sale' && (r.lines.some(l => l.refundable > 0) || r.extras.some(x => x.refundable)), refundId = uuid(), linked = r.payments.some(p => p.method === 'card'), gift = r.payments.find(p => p.method === 'gift');
  const said = await ask({ title: `${r.sale.kind === 'refund' ? 'Refund' : 'Sale'} ${id.slice(0, 8)}`, ok: can ? 'Refund' : null, cancel: 'Close',
    body: <>{S.me.shop.printer && <button type="button" data-print="" onClick={async () => { try { watchPrint((await api(`/sales/${id}/print`, {})).printJob); toast('Printing receipt'); } catch (e) { toast(e.message); } }}>Print receipt</button>}{S.me.shop.emailReceipts && <Pick value="email">Email receipt</Pick>}
      <Table heads={['Item', '#Qty', '#Total', ...(can ? ['Refund'] : [])]} rows={r.lines.map(l => [l.name, l.grams ? amountOf({ soldBy: 'weight' }, l.grams) : l.qty, <>{gbp(l.line_total)}{l.points_off !== 0 && <><br /><span className="muted">{gbp(Math.abs(l.points_off))} by points</span></>}</>, ...(can ? [<input type="number" name={'l' + l.id} aria-label={`How many ${l.name} to refund`} min="0" max={l.refundable} defaultValue={all ? l.refundable : 0} />] : [])])} whole />{r.extras.map(x => (can && x.refundable ? <Check key={x.id} name={`x${x.id}`} on={all}>Take back {x.name}, {gbp(x.amount)}</Check> : <p key={x.id}>{x.name}: {gbp(x.amount)}</p>))}
      {can && <><Select label="Give money back by" name="method" options={[...(linked ? [['card', 'Back to their card']] : []), ...(gift ? [['gift', `Back on gift card ${gift.last4}`]] : []), ...(r.payments.some(p => p.method === 'tab') ? [['tab', 'Off their tab']] : []), ['cash', 'Cash'], ['card_unlinked', 'Separate card machine']]} /><Check name="restock" on>Put it back in stock</Check><Field label="Reason" name="reason" required /><Approver label="Approved by" /></>}</>,
    save: async d => {
      const lines = r.lines.map(l => ({ lineId: l.id, qty: Number(d['l' + l.id]) })).filter(l => l.qty), extras = r.extras.filter(x => d[`x${x.id}`]).map(x => ({ id: x.id })); if (!lines.length && !extras.length) throw new Error('Choose how many to refund');
      const x = await api('/refunds', { id: refundId, saleId: id, lines, extras, method: d.method, restock: !!d.restock, reason: d.reason, approver: { userId: Number(d.userId), pin: d.pin } });
      toast(`Refund ${gbp(-x.total)}${{ cash: ' in cash', card: ' sent back to their card', card_unlinked: ' on the card machine now', gift: ' put back on the gift card', tab: ' taken off their tab' }[d.method]}`);
    } });
  if (said === 'email') await emailIt(id, r.member);
}
/** Email a receipt. A loyalty customer's own address can be used without typing it, and is never shown. */
const emailIt = (id, member) => ask({ title: 'Email the receipt', pic: 'receipt', ok: 'Send it', body: <><p>{member ? 'Leave this empty to use the address they gave when they joined.' : 'Used for this receipt only, then deleted.'}</p><Field label="Email address" name="email" type="email" autoComplete="off" required={!member} autoFocus /></>, save: async d => { const r = await api(`/sales/${id}/email`, { email: d.email || undefined }); toast(r.waiting ? 'Saved, but email is not set up on this server yet' : 'Receipt on its way'); } });

/** Let the next message put the basket back as it is now. It only works while the basket is not being paid for. */
const putBackBasket = () => { const was = structuredClone(S.basket), age = S.age; undoable.offer(() => { if (!canChange()) return; S.basket = was; S.age = age; basketChanged(); }); };
/** The latest sales, a page at a time. Older ones are fetched when they are wanted. */
function SalesList({ first }) {
  const [list, set] = useState(first), [page, go] = useState(0), [end, setEnd] = useState(first.length < S.me.rules.listMost), shown = list.slice(page * PAGE, page * PAGE + PAGE);
  /** Turn the page, fetching older sales when the list runs out. */
  const turn = async n => { if (!end && (n + 1) * PAGE >= list.length) { const more = await api(`/sales?before=${encodeURIComponent(list.at(-1).created_at)}`); set([...list, ...more]); setEnd(more.length < S.me.rules.listMost); } go(n); };
  return <><div className="stack">{shown.map(s => <Pick key={s.id} value={s.id}>{when(s.created_at)}, {s.kind === 'refund' ? 'refund ' : ''}{gbp(s.paid)}, {s.seller}</Pick>)}</div><Pager at={page} size={PAGE} all={list.length} more={!end} go={turn} /></>;
}

/** How much a gift card is for, and its number. A new number is made here, by the till, so nothing is lost if the connection drops after paying. */
function GiftForm({ code }) {
  const [text, set] = useState(code ?? ''), R = S.me.rules.gifts; return <><p>{code ? 'Money goes on the card when this sale is paid.' : 'Scan a card from your own pack, or press the button to print a new one on the receipt.'}</p><div className="with"><label className="field"><span>Gift card number</span><input name="code" value={text} onChange={e => set(e.target.value)} autoComplete="off" required /></label><button type="button" data-new="" onClick={() => set(R.starts + [...crypto.getRandomValues(new Uint8Array(256))].map(n => n >> 4).filter(n => n < 10).slice(0, R.digits - R.starts.length).join(''))}>Make a number</button></div>
    <Money label="How much" name="amount" required /><Buttons>{[1000, 2000, 5000].map(n => <button type="button" key={n} data-note={n} onClick={e => { e.target.form.elements.amount.value = pounds(n); }}>{gbp(n)}</button>)}</Buttons></>;
}
/** Sell or top up a gift card. */
const sellGift = code => ask({ title: 'Gift card', pic: 'card', ok: 'Add to basket', body: <GiftForm code={code} />, save: async d => {
  const amount = pence(d.amount, 'Amount'), R = S.me.rules.gifts, g = await api('/gifts/check', { code: d.code }); if (amount < R.min || amount > R.max) throw new Error(`Gift cards are from ${gbp(R.min)} to ${gbp(R.max)}`); if (g.problem) throw new Error(g.problem);
  const clean = d.code.replace(/[\s-]/g, '').toUpperCase(); addLine({ extra: 'gift', code: clean, name: `Gift card ${clean.slice(-4)}${g.sold ? ' top-up' : ''}`, price: amount });
} });
/** Lottery, PayPoint and the rest: what it is, and how much. */
const service = () => { const all = S.me.shop.services.map(k => [k, S.me.rules.services[k]]); return ask({ title: 'Lottery and services', pic: 'receipt', ok: 'Add to basket', body: <><Choices legend="What is it?" name="service" options={all.map(([k, v]) => [k, v.label])} value={all[0][0]} /><Money label="How much" name="amount" required /><p className="muted">Do it on the company’s own terminal as usual. This keeps the drawer and your records right.</p></>, save: d => { const k = S.me.rules.services[d.service], amount = pence(d.amount, 'Amount'); if (!amount || amount > k.max) throw new Error(`Enter an amount up to ${gbp(k.max)}`); addLine({ extra: 'service', service: d.service, name: k.label, price: k.out ? -amount : amount }); } }); };
/** The weight of something, from the scale or typed in. */
function Weight({ p }) {
  const [kg, set] = useState(''), [note, say] = useState(''), [busy, wait] = useState(false), read = async () => { wait(true); say(''); try { set(String(await weigh() / 1000)); } catch (e) { say(e.message); } finally { wait(false); } }; useEffect(() => { if (hasScale()) read(); }, []);
  const g = Math.round(Number(kg) * 1000); return <><p>{gbp(p.price)} for a kilogram.</p><div className="with"><label className="field"><span>Weight in kilograms</span><input name="kg" value={kg} onChange={e => set(e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0.450" required autoFocus /></label>{hasScale() && <button type="button" data-weigh="" onClick={read} disabled={busy}>{busy ? 'Weighing' : 'Weigh again'}</button>}</div>{note && <p className="bad" role="alert">{note}</p>}<div className="big">{g > 0 ? gbp(weighTotal(p.price, g)) : gbp(0)}</div></>;
}
/** Ask for the weight, then put it in the basket. */
const weighIt = p => { S.find = ''; return ask({ title: `Weigh ${p.name}`, pic: 'count', ok: 'Add to basket', body: <Weight p={p} />, save: d => { const grams = countOf(p, d.kg, 'Weight'); if (!grams || grams > S.me.rules.maxGrams) throw new Error(`Enter a weight up to ${S.me.rules.maxGrams / 1000} kg`); addLine({ productId: p.id, name: p.name, grams, price: p.price }); } }); };
/** Find a loyalty customer, or help a new one to join. */
const loyalty = async () => {
  if (!canChange()) return;
  const r = await ask({ title: 'Loyalty customer', pic: 'people', ok: 'Find them', body: <><p>Scan their card, or type their phone number or email.</p><Field label="Card, phone or email" name="q" required autoComplete="off" autoFocus /><Buttons><Pick value="join">They want to join</Pick></Buttons></>, save: async d => { const c = await api('/customers/find', { q: d.q }); if (!c.id) throw new Error('Not found. Check it, or press "They want to join".'); return c; } });
  const c = r === 'join' ? await join() : r; if (!c?.id) return; S.customer = c; basketChanged(); toast(`${c.name} has ${c.points} points`);
};
/** Join the loyalty scheme. The words to read out are here, because the customer has to agree. */
export const join = (c = {}) => ask({ title: c.id ? 'Change details' : 'Join for points', pic: 'people', ok: c.id ? 'Save' : 'They agreed. Join', body: <>{!c.id && <p>Say: "We keep your name, contact details and what you buy, only to run your points. You can ask us to delete them at any time."</p>}<Field label="Name" name="name" value={c.name} required maxLength="80" autoComplete="off" /><Row><Field label="Phone" name="phone" value={c.phone} type="tel" autoComplete="off" /><Field label="Email" name="email" value={c.email} type="email" autoComplete="off" /></Row><Field label={c.card ? 'New card (leave empty to keep the old one)' : 'Card or key fob (optional)'} name="card" autoComplete="off" />{S.me.shop.emailReceipts && <Check name="receipts" on={c.receipts}>Email them every receipt</Check>}</>,
  save: d => api('/customers', { id: c.id, name: d.name, phone: d.phone, email: d.email, card: d.card, receipts: !!d.receipts, agreed: true }) });

Object.assign(A, {
  manual, refuse, startShift, service, loyalty, weigh: weighIt,
  /** Sell or top up a gift card. */
  gift: () => sellGift(),
  /** A gift card was scanned at the till: pay with it, or put money on it. */
  giftScan: async code => { S.find = ''; const g = await api('/gifts/check', { code }); if (!g.sold) return sellGift(code); const r = await ask({ title: `Gift card ${g.last4}`, pic: 'card', ok: null, cancel: 'Close', body: <><div className="big">{gbp(g.balance)}</div><p>{g.problem ?? `Use by ${g.expiresOn}. To pay with it, press Gift card when the basket is ready.`}</p>{!g.problem && <Pick value="add">Put more money on it</Pick>}</> }); if (r === 'add') await sellGift(code); },
  /** Use this customer's points, or keep them. */
  points: () => { if (canChange()) { S.usePoints = !S.usePoints; basketChanged(); } },
  /** Take the customer off this sale. */
  noCustomer: () => { if (canChange()) { S.customer = null; S.usePoints = false; basketChanged(); } },
  /** Show one category on the shelf. */
  tap: d => { S.tap = Number(d.id); S.find = ''; changed(); },
  /** Put a product in the basket. */
  add: d => { const p = byId(d.id); if (p) add(p); },
  /** One more of a line. */
  more: d => { if (canChange()) { S.basket[d.i].qty++; basketChanged(); } },
  /** Take a whole line out. */
  drop: d => { if (canChange()) { putBackBasket(); const [l] = S.basket.splice(d.i, 1); basketChanged(); toast(`${l.name} taken out`); } },
  /** One less of a line. */
  less: d => { if (canChange()) { if (--S.basket[d.i].qty < 1) S.basket.splice(d.i, 1); basketChanged(); } },
  /** Empty the basket. */
  clear: () => { if (canChange()) { putBackBasket(); S.basket = []; S.age = S.customer = S.order = null; S.usePoints = false; basketChanged(); toast('Basket cleared'); } },
  /** Take payment. */
  pay: d => pay(d.how),
  /** Go to the basket on a small screen. */
  jump: () => document.querySelector('.basket').scrollIntoView({ block: 'start' }),
  /** Put this basket aside for later. */
  park: () => { if (!canChange()) return; if (S.order) return toast('Finish or leave this order first'); S.parked.push({ at: Date.now(), lines: S.basket, customer: S.customer }); memory.set('parked', S.parked.map(({ customer, ...p }) => p)); S.basket = []; S.age = S.customer = null; S.usePoints = false; basketChanged(); },
  /** Bring a parked basket back. */
  unpark: async () => { if (S.basket.length) return toast('Finish or park this sale first'); const i = await ask({ title: 'Parked sales', ok: null, body: <div className="stack">{S.parked.map((p, i) => <Pick key={i} value={String(i)}>{when(p.at)}: {p.lines.map(l => l.name).slice(0, 3).join(', ')}</Pick>)}</div> }); if (i == null) return; [{ lines: S.basket, customer: S.customer = null }] = S.parked.splice(i, 1); memory.set('parked', S.parked.map(({ customer, ...p }) => p)); S.age = null; basketChanged(); },
  /** Count the drawer and finish the shift. */
  endShift: async () => {
    if (S.queue.length) return toast('Wait until the saved sales have been sent, then count the drawer');
    const r = await ask({ title: 'End shift', ok: 'Finish count', body: <><p>Count everything in the drawer, including the starting cash. You will see the expected amount afterwards.</p><Money label="Cash counted" name="counted" required /></>, save: d => api('/shift/close', { counted: pence(d.counted) }) });
    if (!r) return; S.me.shift = null; changed();
    await ask({ title: r.difference ? `${gbp(Math.abs(r.difference))} ${r.difference > 0 ? 'over' : 'short'}` : 'The drawer matches', body: <p>Counted {gbp(r.counted)}. Expected {gbp(r.expected)}.</p>, ok: 'Done', cancel: null });
  },
  /** Open the drawer without a sale, with a reason. */
  drawer: async () => { if (!S.me.shift && !(await startShift())) return; await ask({ title: 'Open drawer without a sale', ok: 'Open drawer', body: <><Choices legend="What for?" name="kind" options={[['no_sale', 'Give change'], ['safe_drop', 'Move cash to safe'], ['pay_out', 'Take cash out'], ['pay_in', 'Put cash in']]} /><Money label="Amount, if cash moves" name="amount" /><Field label="Reason" name="reason" required maxLength="200" /></>, save: async d => { const r = await api('/drawer', { kind: d.kind, reason: d.reason, amount: d.kind === 'no_sale' ? 0 : pence(d.amount) }); toast(r.printer ? 'Drawer opening recorded' : 'Recorded. Open the drawer by hand.'); watchPrint(r.printJob, true); } }); },
  /** Look back at sales, print a receipt or give a refund. */
  recent: async () => { const list = await api('/sales'), id = await ask({ title: 'Recent sales', ok: null, cancel: 'Close', body: list.length ? <SalesList first={list} /> : <p>No sales yet.</p> }); if (id) await oneSale(id); },
  /** Sales kept on this till, waiting to be sent. */
  queue: () => ask({ title: 'Sales waiting to send', ok: 'Send now', cancel: 'Close', body: <Table heads={['When', '#Paid', 'Status']} rows={S.queue.map(q => [when(q.createdAt), gbp(q.payments.reduce((t, p) => t + p.amount, 0)), q.error ? <span className="bad">{q.error}</span> : 'Waiting'])} />, save: sync }),
  /** Scan with the camera. */
  camera: async () => { S.seen = null; const r = await ask({ title: 'Point at the barcode', ok: null, body: <CameraPick /> }); if (r === 'seen' && S.seen) scan(S.seen); },
});
