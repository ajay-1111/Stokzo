// "Edit everything": one place to search and change products, prices, people, suppliers, categories, offers and shop details.
import { useMemo, useRef, useState } from 'react';
import { find as findIn } from '../../../shared/search.js';
import { api, refreshProducts } from '../lib/api.js';
import { ask } from '../ui/Dialog.jsx';
import { S, changed, rank, toast, undoable } from '../lib/store.js';
import { gbp, many, pence, pounds } from '../lib/format.js';
import { Act, Buttons, Choices, Field, PAGE, Pager, Panel, Select, Table, Top, keepWords, showTop, tidyName } from '../ui/controls.jsx';
import { Goods } from '../ui/Art.jsx';
import { loaded } from './loaded.jsx';

/** The boxes in the big table: what each is called, and how to show and read it. */
const BOXES = [['price', 'Price (£)', pounds, v => pence(v, 'Price')], ['cost', 'Cost (£)', pounds, v => pence(v, 'Cost')], ['stock', 'In stock', String, v => { if (!/^\d{1,5}$/.test(v.trim())) throw new Error('Stock should be a whole number'); return Number(v); }]];
/** Make a price tidy: as it is, to the nearest 5p, or ending in 9. */
const tidy = (p, how) => Math.max(1, how === '5' ? Math.round(p / 5) * 5 : how === '9' ? Math.floor(p / 10) * 10 + 9 : Math.round(p));

/** Work out new prices for many products. They land in the table to be checked, and nothing is saved yet. */
async function manyPrices(set) {
  const groups = [['all', 'Everything'], ...S.me.categories.filter(c => S.products.some(p => p.categoryId === c.id)).map(c => [`c${c.id}`, c.name]), ...S.me.suppliers.map(s => [`s${s.id}`, `From ${s.name}`])];
  await ask({ title: 'Change many prices', pic: 'chart', ok: 'Show me first', body: <><Select label="Which products?" name="group" options={groups} /><Choices legend="Up or down?" name="way" value="1" options={[['1', 'Up'], ['-1', 'Down']]} /><div className="row"><Field label="By how much" name="by" value="5" inputMode="decimal" required /><Select label="In" name="unit" options={[['%', 'percent'], ['p', 'pence']]} /></div><Select label="Then make it" name="tidy" options={[['0', 'Exactly that'], ['5', 'The nearest 5p'], ['9', 'End in 9, such as £2.49']]} value="5" /><p className="muted">You see every new price before anything is saved.</p></>,
    save: async f => {
      const by = Number(f.by); if (!(by > 0 && by <= 1000)) throw new Error('Enter how much, such as 5'); const next = {};
      for (const p of S.products) if (f.group === 'all' || f.group === `c${p.categoryId}` || f.group === `s${p.supplierId}`) { const price = tidy(f.unit === '%' ? p.price * (1 + (by * f.way) / 100) : p.price + by * f.way, f.tidy); if (price !== p.price) next[p.id] = { price: pounds(price) }; }
      if (!Object.keys(next).length) throw new Error('No price would change'); set(next); toast(`${many(Object.keys(next).length, 'new price')} to check. Nothing is saved yet.`);
    } });
}
/** Every product in one table that can be typed into, like a spreadsheet. */
function Products() {
  const [find, setFind] = useState(''), [only, setOnly] = useState('all'), edits = S.edits, setEdits = v => { S.edits = typeof v === 'function' ? v(S.edits) : v; changed(); }, [page, go] = useState(0), top = useRef(null), [busy, setBusy] = useState(false), n = Object.keys(edits).length;
  const { items: list, guessed } = useMemo(() => { return findIn(find, S.products.filter(p => (only === 'all' || (only === 'changed' ? edits[p.id] : only === 'label' ? p.labelDue : only === 'low' ? p.low : String(p.categoryId) === only))), { codes: p => p.codes }); }, [find, only, edits, S.products]);
  /** Remember one typed box, or forget it when it is back to how it was. */
  const type = (p, k, v) => setEdits(all => { const mine = { ...all[p.id], [k]: v }, box = BOXES.find(b => b[0] === k); if (v === (box ? box[2](p[k]) : String(p[k] ?? ''))) delete mine[k]; const next = { ...all, [p.id]: mine }; if (!Object.keys(mine).length) delete next[p.id]; return next; });
  /** Save every change together. If one is wrong, none are saved and nothing typed is lost. */
  const save = async () => {
    setBusy(true);
    try {
      const items = Object.entries(edits).map(([id, e]) => { const p = S.products.find(x => x.id === Number(id)), out = { id: p.id, was: {} }; for (const [k, v] of Object.entries(e)) { try { out[k] = k === 'name' ? v.trim() : k === 'categoryId' ? Number(v) : BOXES.find(b => b[0] === k)[3](v); } catch (x) { throw new Error(`${p.name}: ${x.message}`); } out.was[k] = p[k]; } return out; });
      const r = await api('/products/change', { items }); setEdits({}); await refreshProducts(); toast(`Saved ${many(r.saved, 'product')}`);
    } catch (e) { toast(e.message); if (e.code === 'changed') await refreshProducts(); } finally { setBusy(false); }
  };
  const at = Math.min(page, Math.max(0, Math.ceil(list.length / PAGE) - 1)), due = S.products.filter(p => p.labelDue).length, cell = (p, k) => edits[p.id]?.[k] ?? (BOXES.find(b => b[0] === k)?.[2](p[k]) ?? p[k]);
  return <><Panel><div className="bar"><Field label="Search by name or barcode" name="find" type="search" onChange={e => { setFind(e.target.value); go(0); }} /><Select label="Show" name="only" onChange={e => { setOnly(e.target.value); go(0); }} options={[['all', 'All products'], ['changed', 'Changed, not saved'], ['low', 'Running low'], ['label', 'Needs a new shelf label'], ...S.me.categories.map(c => [String(c.id), c.name])]} />
    <button type="button" data-act="manyPrices" onClick={() => manyPrices(setEdits)}>Change many prices</button><Act act="labels" disabled={!due}>{due ? `Print ${many(due, 'shelf label')}` : 'Shelf labels are up to date'}</Act><Act act="product">Add product</Act></div></Panel>
    <Panel>{guessed && <p className="guess" role="status">Nothing is spelled exactly like that. Did you mean one of these?</p>}<div className="scroll" ref={top}><table className="grid"><thead><tr><th>Product</th><th>Category</th>{BOXES.map(b => <th key={b[0]}>{b[1]}</th>)}<th>Margin</th><th /></tr></thead><tbody>{list.slice(at * PAGE, at * PAGE + PAGE).map(p => { let m = ''; try { const c = S.me.categories.find(x => x.id === Number(cell(p, 'categoryId'))), net = pence(cell(p, 'price')) / (1 + c.vat_rate / 100); m = net ? `${Math.round((1 - pence(cell(p, 'cost')) / net) * 100)}%` : ''; } catch { /* still typing */ }
      return <tr key={p.id} className={edits[p.id] ? 'edited' : ''}><td><span className="named"><Goods p={p} /><input aria-label={`Name of ${p.name}`} value={cell(p, 'name')} maxLength="80" spellCheck lang="en-GB" onChange={e => type(p, 'name', e.target.value)} onBlur={e => { const was = e.target.value, r = tidyName(was); if (!edits[p.id]?.name || !r.changes.length) return; type(p, 'name', r.text); undoable.offer(() => { keepWords(r.changes); type(p, 'name', was); }); toast(`Spelling corrected: ${r.text}`); }} /></span></td><td><select aria-label={`Category of ${p.name}`} value={cell(p, 'categoryId')} onChange={e => type(p, 'categoryId', e.target.value)}>{S.me.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
        {BOXES.map(([k, t]) => <td key={k} data-t={t}><input aria-label={`${t} of ${p.name}`} inputMode={k === 'stock' ? 'numeric' : 'decimal'} value={cell(p, k)} onChange={e => type(p, k, e.target.value)} /></td>)}<td className="num" data-t="Margin">{m}</td><td><Buttons><Act act="product" id={p.id} look="plain">More</Act><Act act="history" id={p.id} look="plain">Prices</Act></Buttons></td></tr>; })}</tbody></table></div>
      {!list.length && <p className="muted">Nothing matches.</p>}<Pager at={at} size={PAGE} all={list.length} go={n => { go(n); showTop(top.current); }} /></Panel>
    {n > 0 && <div className="savebar" role="status"><span>{many(n, 'product')} changed, not saved yet</span><button type="button" onClick={() => setEdits({})} disabled={busy}>Undo all</button><button type="button" className="go" id="saveall" onClick={save} disabled={busy}>Save all</button></div>}</>;
}
/** The other lists. Each row opens the full form. */
const LISTS = {
  people: d => <Panel title="People"><Buttons><Act act="person" look="go">Add person</Act></Buttons><Table heads={['Name', 'Role', '#Pay', '']} rows={d.staff.filter(u => !u.erased).map(u => [<>{u.name}{u.active ? '' : ' (left)'}</>, u.role, u.payRate ? gbp(u.payRate) : 'Not set', <Act act="person" id={u.id}>Edit</Act>])} /></Panel>,
  suppliers: d => <Panel title="Suppliers"><Buttons><Act act="supplier" look="go">Add supplier</Act></Buttons><Table heads={['Name', 'Email', '#Days to deliver', '']} rows={d.suppliers.map(s => [s.name, s.email ?? 'None', s.leadDays, <Act act="supplier" id={s.id}>Edit</Act>])} none="No suppliers yet." pic="basket" /></Panel>,
  categories: () => <Panel title="Categories"><Buttons>{rank(S.me.user) > 2 && <Act act="category" look="go">Add category</Act>}</Buttons><Table heads={['Name', '#VAT', 'Age check', '']} rows={S.me.categories.map(c => [c.name, `${c.vat_rate}%`, S.me.rules.age[c.rule]?.label ?? 'None', c.own && rank(S.me.user) > 2 ? <Act act="category" id={c.id}>Edit</Act> : <span className="muted">Standard</span>])} /></Panel>,
  offers: d => <Panel title="Offers"><Buttons><Act act="deal" look="go">Add an offer</Act></Buttons><Table heads={['Offer', '#Price', 'Running', '']} rows={d.deals.map(o => [o.name, `${o.qty} for ${gbp(o.price)}`, o.active ? 'Yes' : 'No', <Act act="deal" id={o.id}>Edit</Act>])} none="No offers yet." pic="basket" /></Panel>,
  shop: d => <Panel title="Shop"><Table heads={['What', 'Now', '']} rows={[['Name, VAT number and alcohol hours', d.shop.name, <Act act="shopSet">Edit</Act>], ['Ordering and emails', `Orders last ${d.stock.coverDays} days`, <Act act="stockSet">Edit</Act>], ['Receipts and drawer', d.receipt.footer || 'Standard', <Act act="drawerSet">Edit</Act>], ['Privacy notice', d.privacy.contact || 'No contact yet', <Act act="notice">Edit</Act>], ['Devices', 'Till, scanner, printer, card machine', <Act act="go" view="devices">Open</Act>]]} /></Panel>,
};
/** Which lists each role may open. */
const TABS = [['products', 'Products and prices', 2], ['offers', 'Offers', 2], ['suppliers', 'Suppliers', 2], ['categories', 'Categories', 2], ['people', 'People', 3], ['shop', 'Shop', 3]];
/** The screen. */
export const Manage = loaded(async () => {
  await refreshProducts(); const owner = rank(S.me.user) > 2, [deals, suppliers, staff, settings] = await Promise.all([api('/deals'), api('/suppliers'), owner ? api('/staff') : [], owner ? api('/settings') : {}]); return { ...settings, deals, suppliers, staff };
}, d => {
  const tabs = TABS.filter(t => rank(S.me.user) >= t[2]), at = tabs.find(t => t[0] === S.tab)?.[0] ?? 'products';
  return <><Top title="Edit everything" pic="stock" line="Search, type over anything, and save it all at once. Every change is recorded with who made it."><Act act="importFile">Import a price file</Act><Act act="undoList">Undo a change</Act>{rank(S.me.user) > 2 && <Act act="go" view="log">See all changes</Act>}</Top>
    <div className="tabs" role="group" aria-label="What to edit">{tabs.map(([k, t]) => <button type="button" key={k} data-tab={k} aria-pressed={k === at} onClick={() => { S.tab = k; changed(); }}>{t}</button>)}</div>{at === 'products' ? <Products /> : LISTS[at](d)}</>;
});
