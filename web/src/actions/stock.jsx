// Everything the stock and order buttons do.
import { useRef, useState } from 'react';
import { A } from '../lib/actions.js';
import { api, download, refreshProducts, reloadMe } from '../lib/api.js';
import { S, amountOf, byId, countOf, rank, typedCount, refresh, toast } from '../lib/store.js';
import { gbp, many, need, pence, pounds, when } from '../lib/format.js';
import { readCsv } from '../../../shared/csv.js';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Area, Check, Choices, Field, Money, NameBox, ProductPick, Row, Select, Table, tidyName } from '../ui/controls.jsx';

/** Suppliers as choices, with an empty one first. */
const suppliers = () => [['', 'None'], ...S.me.suppliers.map(s => [s.id, s.name])];
/** The barcodes box, with a button that looks the first one up and fills in what it finds. */
function Codes({ p }) {
  const box = useRef(null), [note, setNote] = useState('');
  /** Ask the shop's product database about this barcode. */
  const look = async () => {
    const form = box.current.form.elements; setNote('');
    try {
      const code = box.current.value.split(/\s+/)[0]; if (!code) throw new Error('Scan or type the barcode first');
      const r = await api('/products/lookup', { code }); if (r.productId && r.productId !== p.id) throw new Error(`That barcode is already on ${byId(r.productId)?.name ?? 'another product'}`);
      if (r.found) { form.name.value ||= r.found.name; if (r.found.price && !form.price.value) form.price.value = pounds(r.found.price); setNote(`Found: ${r.found.name}`); } else if (!r.productId) setNote('Not found. Type the details in, or choose a product database in Set up.');
    } catch (x) { setNote(x.message); }
  };
  return <><div className="with"><label className="field"><span>Barcodes, separated by spaces</span><input ref={box} name="codes" defaultValue={(p.codes ?? []).join(' ')} /></label><button type="button" data-look="" onClick={look}>Look up</button></div>{note && <p role="status">{note}</p>}</>;
}
/** Read how many of a product, and stop at none. */
const some = (productId, v) => countOf(byId(productId), v) || (() => { throw new Error('Enter how many'); })();
/** Pick several products and how many of each, one at a time. */
export async function pickLines(title, { finish = 'Finish' } = {}) {
  const lines = [];
  for (;;) {
    const r = await ask({ title, pic: 'van', ok: 'Add', body: <>{lines.length > 0 && <><Table heads={['Product', '#How many']} rows={lines.map(l => [byId(l.productId)?.name, amountOf(byId(l.productId), l.qty)])} /><Pick value="done" look="go">{finish}</Pick></>}<ProductPick /><Field label="How many (kilograms, if sold by weight)" name="qty" type="number" step="any" min="0" required /></>,
      save: async d => { const productId = need(d.productId, 'Choose a product'), have = lines.find(l => l.productId === productId), qty = some(productId, d.qty); if (have) have.qty = qty; else lines.push({ productId, qty }); } });
    if (r === 'done') return lines; if (!r) return null;
  }
}
/** The columns a price file can have, and how to recognise each from its heading. */
const COLUMNS = [['code', 'Barcode', /bar|ean|gtin|upc/i], ['name', 'Name', /name|desc|product|item/i], ['cost', 'Cost', /cost|trade|wholesale|nett?/i], ['price', 'Selling price', /rrp|retail|sell|price/i], ['caseSize', 'Case size', /case|pack|size/i]];
/** One cell of a price file as the server wants it. */
const cell = (k, v) => (v == null || v === '' ? null : k === 'cost' || k === 'price' ? Math.round(Number(v.replace(/[£,\s]/g, '')) * 100) : k === 'caseSize' ? Number(v) : v);

Object.assign(A, {
  /** Add or change a product. */
  product: d => {
    const p = { ...(byId(d.id) ?? { name: d.name }) }, plu = p.codes?.find(c => /^PLU\d+$/.test(c)); if (plu) p.codes = p.codes.filter(c => c !== plu);
    return ask({ title: p.id ? 'Edit product' : 'Add product', body: <><NameBox label="Name" name="name" value={p.name} required /><Row><Select label="Category" name="categoryId" options={S.me.categories.map(c => [c.id, c.name])} value={p.categoryId} /><Select label="Supplier" name="supplierId" options={suppliers()} value={p.supplierId} /></Row>
      <Row><Select label="Sold by" name="soldBy" options={[['each', 'The item'], ['weight', 'Weight, priced for a kilogram']]} value={p.soldBy} /><Field label="Number on scale labels (if weighed)" name="plu" value={plu?.slice(3)} inputMode="numeric" maxLength="5" /></Row><Row><Money label="Selling price, with VAT" name="price" value={p.price} required /><Money label="Cost, before VAT" name="cost" value={p.cost ?? 0} required /></Row><Row><Field label="Offer: how many" name="offerQty" value={p.offerQty} type="number" min="2" /><Money label="Offer price" name="offerPrice" value={p.offerPrice} /></Row>
      <Row><Field label="Sold to you in cases of" name="caseSize" value={typedCount(p, p.caseSize ?? 1)} type="number" step="any" min="0" required /><Field label="Spare stock to keep" name="safety" value={typedCount(p, p.safety ?? 0)} type="number" step="any" min="0" required /></Row><Row><Money label="Duty plus VAT floor (alcohol)" name="floor" value={p.floor ?? 0} />{!p.id && <Field label="In stock now" name="openingStock" value={0} type="number" step="any" min="0" />}</Row>
      <Row><Select label="Bottle or can (for deposits)" name="container" options={[['none', 'Neither'], ['plastic', 'Plastic bottle'], ['metal', 'Can'], ['glass', 'Glass bottle']]} value={p.container} /><Field label="Containers in each" name="containers" value={p.containers ?? 1} type="number" min="1" max="99" required /></Row><Money label="Price printed on the pack, if any" name="marked" value={p.marked} />
      <Codes p={p} /><Check name="quick" on={p.quick}>Show as a quick item on the till</Check><Check name="keyItem" on={p.keyItem}>Alert straight away when low</Check><Check name="daily" on={p.daily}>Newspaper or magazine, returned if not sold</Check><Check name="online" on={p.online ?? true}>Customers can order it ahead</Check>{p.id && <Check name="active" on>Still on sale</Check>}</>,
      save: async f => { const how = { soldBy: f.soldBy }, plus = f.plu.trim() ? [`PLU${Number(f.plu)}`] : []; if (plus.length && !/^\d{1,5}$/.test(f.plu.trim())) throw new Error('The number on scale labels has up to 5 digits'); const r = await api('/products', { id: p.id, container: f.container, containers: Number(f.containers), marked: f.marked ? pence(f.marked, 'Printed price') : null, daily: !!f.daily, online: !!f.online, soldBy: f.soldBy, name: f.name, categoryId: Number(f.categoryId), supplierId: Number(f.supplierId) || null, price: pence(f.price, 'Price'), cost: pence(f.cost, 'Cost'), floor: pence(f.floor || '0'), offerQty: Number(f.offerQty) || null, offerPrice: f.offerQty ? pence(f.offerPrice, 'Offer price') : null, caseSize: countOf(how, f.caseSize, 'Case size') || 1, safety: countOf(how, f.safety, 'Spare stock'), openingStock: countOf(how, f.openingStock ?? '0', 'Stock'), codes: [...f.codes.split(/\s+/).filter(Boolean), ...plus], quick: !!f.quick, keyItem: !!f.keyItem, active: p.id ? !!f.active : true }); toast(r.warning ?? 'Product saved'); refresh(); } });
  },
  /** Every price a product has had, and who changed it. */
  history: async d => {
    const p = byId(d.id), rows = await api(`/products/history?id=${p.id}`), move = (a, b) => (a == null ? gbp(b) : `${gbp(a)} to ${gbp(b)}`);
    await ask({ title: p.name, pic: 'chart', ok: null, cancel: 'Close', body: <><p>Now {gbp(p.price)}. This comes from the sealed records, so nobody can tidy it up.</p><Table heads={['When', 'Change', 'Who']} rows={rows.map(r => [when(r.at), [r.to != null && r.from !== r.to && `Price ${move(r.from, r.to)}`, r.costTo != null && r.costFrom !== r.costTo && `Cost ${move(r.costFrom, r.costTo)}`].filter(Boolean).join(', '), r.name ?? 'Stokzo'])} none="No changes yet." pic="chart" /></> });
  },
  /** Print shelf labels for every price that has changed, then note that they are on the shelf. */
  labels: async () => {
    const due = S.products.filter(p => p.labelDue).slice(0, S.me.rules.labels.most), { columns, rows } = S.me.rules.labels;
    const f = await ask({ title: 'Print shelf labels', pic: 'printer', ok: 'Open the sheet', body: <><p>{many(due.length, 'label')} to print, on A4 sheets of {columns * rows}. Set your printer to actual size.</p><Field label="First label to use, if the sheet is part used" name="start" value={1} type="number" min="1" max={columns * rows} required /></> }); if (!f) return;
    const a = document.createElement('a'); a.href = `/api/labels.pdf?ids=${due.map(p => p.id).join(',')}&start=${f.start}`; a.download = 'shelf-labels.pdf'; a.click();
    if (await ask({ title: 'Are the labels on the shelf?', pic: 'printer', ok: 'Yes, all done', cancel: 'Not yet', body: <p>If not, they stay on the list.</p> })) { await api('/labels/done', { items: due.map(p => ({ id: p.id, price: p.price })) }); toast('Labels up to date'); await refreshProducts(); refresh(); }
  },
  /** Add somebody the shop buys from, or change their details. */
  supplier: d => { const s = S.data?.suppliers?.find(x => x.id === Number(d.id)) ?? {}; return ask({ title: s.id ? 'Change supplier' : 'Add supplier', body: <><Field label="Name" name="name" value={s.name} required /><Field label="Email (optional)" name="email" value={s.email} type="email" /><Field label="Days from order to delivery" name="leadDays" value={s.leadDays ?? 2} type="number" min="0" max="60" required /></>, save: async f => { await api('/suppliers', { ...f, id: s.id, leadDays: Number(f.leadDays) }); await reloadMe(); toast('Supplier saved'); refresh(); } }); },
  /** Book in a delivery, line by line. */
  receive: async () => {
    const lines = [], manager = rank(S.me.user) > 1; let again = true, ref = '';
    while (again) {
      again = await ask({ title: 'Book in delivery', ok: 'Add to delivery', cancel: lines.length ? 'Cancel delivery' : 'Cancel', body: <>{lines.length > 0 && <><Table heads={['Added', '#Quantity']} rows={lines.map(l => [byId(l.productId).name, amountOf(byId(l.productId), l.qty)])} /><Pick value="done" look="go">Finish delivery</Pick></>}<ProductPick /><Row><Field label="How many single items, or kilograms" name="qty" type="number" step="any" min="0" required /><Field label="Use-by date (optional)" name="expiresOn" type="date" /></Row><Row>{manager && <Money label="Cost each (or a kilogram), before VAT" name="cost" />}<Field label="Invoice number (optional)" name="reference" value={ref} /></Row></>,
        save: async d => { const productId = need(d.productId, 'Choose a product'); lines.push({ productId, qty: some(productId, d.qty), cost: d.cost ? pence(d.cost, 'Cost') : null, expiresOn: d.expiresOn || null }); ref = d.reference; } });
      if (again === 'done') break; if (!again) return;
    }
    const r = await api('/stock/receive', { lines, reference: ref }); toast('Delivery booked in'); refresh();
    if (manager && r.warnings.length) await ask({ title: 'Some costs went up', ok: 'Got it', cancel: null, body: <Table heads={['Product', '#Margin was', '#Now', '#Price to keep it']} rows={r.warnings.map(w => [w.product, w.marginBefore + '%', w.marginNow + '%', w.suggestedPrice ? `${gbp(w.price)} to ${gbp(w.suggestedPrice)}` : ''])} /> });
  },
  /** Count a shelf, or write something off. */
  adjust: () => ask({ title: 'Count or write off', body: <><ProductPick /><Choices legend="What happened?" name="reason" options={[['count', 'I counted it'], ['breakage', 'Broken'], ['expired', 'Out of date'], ['theft', 'Stolen'], ['own_use', 'Used in shop'], ['return_to_supplier', 'Sent back']]} /><Field label="How many, or kilograms? For a count, enter what is on the shelf" name="qty" type="number" step="any" min="0" required /><Field label="Note (optional)" name="note" /></>, save: async d => { const productId = need(d.productId, 'Choose a product'), p = byId(productId), r = await api('/stock/adjust', { productId, reason: d.reason, qty: countOf(p, d.qty), note: d.note }); toast(`Stock is now ${amountOf(p, r.stock)}`); refresh(); } }),
  /** Tell the owner that a shelf is empty. */
  empty: () => ask({ title: 'Shelf is empty', ok: 'Tell the owner', body: <Field label="What has run out?" name="detail" required maxLength="200" spellCheck lang="en-GB" onBlur={e => { e.target.value = tidyName(e.target.value).text; }} />, save: async d => { await api('/log', { kind: 'empty_shelf', detail: d.detail }); toast('Recorded for the owner'); } }),
  /** Mark a dated batch as sold or cleared. */
  clearBatch: async d => { await api('/stock/expiring', { id: Number(d.id) }); refresh(); },
  /** Copy the order list as text. */
  copyOrder: async () => { const g = await api('/stock/order'); await navigator.clipboard.writeText(Object.entries(g).map(([s, i]) => `${s}\n${i.filter(x => x.suggest).map(x => `${x.name}: ${x.cases} x case of ${x.caseSize}`).join('\n')}`).join('\n\n')); toast('Order list copied'); },
  /** Save the order list as a file. */
  orderFile: async () => { const g = await api('/stock/order'), safe = x => `"${String(x).replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`; download('order-list.csv', `\ufeffSupplier,Product,Order\r\n${Object.entries(g).flatMap(([s, items]) => items.filter(i => i.suggest).map(i => [s, i.name, i.suggest].map(safe).join(','))).join('\r\n')}`, 'text/csv'); },
  /** Say which product a manual sale really was. */
  match: d => { const l = S.data.list.find(x => x.id === Number(d.id)); return ask({ title: `Match "${l.name}"`, pic: 'scanner', ok: 'Match', body: <><p>Sold for {gbp(l.unit_price)}. If it is a new product, add it in Stock first.</p><ProductPick label="Which product was it?" /></>, save: async f => { const r = await api('/manual', { lineId: l.id, productId: need(f.productId, 'Choose a product') }); await refreshProducts(); toast(r.learned ? 'Matched. The till now knows this barcode.' : 'Matched'); refresh(); } }); },
  /** Add many products from a wholesaler's price file. */
  importFile: async () => {
    let rows, kept, seen;
    if (!await ask({ title: 'Import a price file', pic: 'receipt', ok: 'Next', body: <><p>Most wholesalers can send a spreadsheet of products. Save it as CSV, then choose it here. You see every change before anything is saved.</p><Field label="File" name="file" type="file" accept=".csv,.txt,text/csv" required /></>, save: async d => { if (d.file.size > 1_800_000) throw new Error('That file is too big. Split it in two.'); rows = readCsv(await d.file.text()); if (rows.length < 2) throw new Error('That file has no rows'); return true; } })) return;
    const heads = rows[0], taken = new Set(), guess = r => { const i = heads.findIndex((h, k) => !taken.has(k) && r.test(h)); if (i >= 0) taken.add(i); return i; };
    if (!await ask({ title: 'Which column is which?', pic: 'count', ok: 'Check the file', body: <>{COLUMNS.map(([k, t, r]) => <Select key={k} label={t} name={k} options={[[-1, 'Not in the file'], ...heads.map((h, i) => [i, h || `Column ${i + 1}`])]} value={guess(r)} />)}<Select label="Put new products in" name="categoryId" options={S.me.categories.map(c => [c.id, c.name])} /><Select label="Supplier" name="supplierId" options={suppliers()} /><Check name="prices">Also change my selling prices to match the file</Check></>,
      save: async f => { kept = { categoryId: Number(f.categoryId), supplierId: Number(f.supplierId) || null, prices: !!f.prices, rows: rows.slice(1).map(r => Object.fromEntries(COLUMNS.map(([k]) => [k, cell(k, f[k] === '-1' ? null : r[Number(f[k])])]))) }; seen = await api('/products/import', kept); } })) return;
    if (await ask({ title: 'Check before saving', pic: 'count', ok: seen.add + seen.change ? 'Save these changes' : null, body: <><div className="takings">{[[seen.add, 'new'], [seen.change, 'changed'], [seen.same, 'the same'], [seen.problemCount, 'skipped']].map(([n, t]) => <div key={t}><b>{n}</b>{t}</div>)}</div>{seen.examples.map(x => <p key={x}>{x}</p>)}{seen.problems.length > 0 && <Table heads={['#Row', 'Problem']} rows={seen.problems.map(p => [p.n + 1, p.problem])} />}</> })) { await api('/products/import', { ...kept, apply: true }); toast('Products saved'); await refreshProducts(); refresh(); }
  },
  /** Make an order for everything that is running low, one per supplier. */
  orderAuto: async () => {
    const groups = Object.entries(await api('/stock/order')).map(([name, items]) => [name, items.filter(i => i.suggest)]).filter(g => g[1].length); if (!groups.length) return toast('Nothing needs ordering right now');
    if (!await ask({ title: 'Order what is low', pic: 'van', ok: `Make ${many(groups.length, 'order')}`, body: groups.map(([n, items]) => <div key={n}><h3>{n}</h3><Table heads={['Product', '#Order']} rows={items.map(i => [i.name, amountOf(i, i.suggest)])} /></div>) })) return;
    for (const [name, items] of groups) await api('/orders', { supplierId: S.me.suppliers.find(s => s.name === name)?.id ?? null, lines: items.map(i => ({ productId: S.products.find(p => p.name === i.name).id, qty: i.suggest })) });
    toast('Orders made. Check and send them.'); refresh();
  },
  /** Make an order by hand. */
  orderNew: async () => {
    const s = await ask({ title: 'New order', pic: 'van', ok: 'Choose products', body: <><Select label="Supplier" name="supplierId" options={suppliers()} /><Field label="Note (optional)" name="note" maxLength="200" /></> }); if (!s) return;
    const lines = await pickLines('What to order', { finish: 'Make this order' }); if (!lines) return;
    await api('/orders', { supplierId: Number(s.supplierId) || null, note: s.note, lines }); toast('Order made. Check and send it.'); refresh();
  },
  /** Send an order, by email when the supplier has an address. */
  orderSend: async d => { const o = S.data.orders.find(x => x.id === Number(d.id)), r = await ask({ title: `Send order ${o.id}`, pic: 'van', ok: o.canEmail ? 'Email it to them' : 'I have sent it myself', body: <><Table heads={['Product', '#Order']} rows={o.lines.map(l => [l.name, amountOf(l, l.qty)])} />{o.canSystem && <Pick value="system" look="go">Send it to {o.supplier}’s own system</Pick>}{o.canEmail ? <><p>{o.supplier} gets the list by email, without your prices.</p><Pick value="self">I have already sent it myself</Pick></> : <p>This supplier has no email address, so send it your usual way.</p>}</> }); if (!r) return; await api('/orders/send', { id: o.id, system: r === 'system', email: r !== 'self' && r !== 'system' && o.canEmail }); toast('Order marked as sent'); refresh(); },
  /** Book in what arrived from an order. */
  orderIn: d => {
    const o = S.data.orders.find(x => x.id === Number(d.id));
    return ask({ title: `Order ${o.id} has arrived`, pic: 'van', ok: 'Book in', body: <><p>Change any number that is different on the delivery.</p><Table heads={['Product', '#Arrived']} rows={o.lines.map(l => [l.name, <input type="number" step="any" min="0" name={`q${l.productId}`} aria-label={`How many ${l.name} arrived`} defaultValue={typedCount(l, Math.max(0, l.qty - l.received))} />])} whole /><Check name="finish" on>Nothing more is coming on this order</Check></>,
      save: async f => { const lines = o.lines.map(l => ({ productId: l.productId, qty: countOf(l, f[`q${l.productId}`]) })).filter(l => l.qty); if (!lines.length) throw new Error('Enter what arrived'); await api('/orders/receive', { id: o.id, lines, finish: !!f.finish }); toast('Delivery booked in'); refresh(); } });
  },
  /** Cancel an order. */
  orderStop: async d => { if (await ask({ title: 'Cancel this order?', pic: 'van', ok: 'Cancel order', cancel: 'Keep it', body: <p>If it has already been sent, tell the supplier too.</p> })) { await api('/orders/cancel', { id: Number(d.id) }); refresh(); } },
  /** Record something that went wrong in the shop. */
  incident: () => ask({ title: 'Record incident', body: <><p>If anyone is in danger, call 999 first.</p><Choices legend="Type" name="detail" options={['Theft', 'Threat or abuse', 'Violence', 'Accident', 'Other'].map(x => [x, x])} /><Area label="What happened?" name="note" rows={4} maxLength="500" required /></>, save: async d => { await api('/log', { kind: 'incident', ...d }); toast('Incident recorded'); refresh(); } }),
});
