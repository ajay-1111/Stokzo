// What the buttons do for talking, alerts, customer screens, trips, shelves, fridges, cameras, claims, and the plan.
import { useEffect, useState } from 'react';
import { A } from '../lib/actions.js';
import { alertAddress, alertNow, alertStop, canAlert } from '../lib/alerts.js';
import { api, reloadMe } from '../lib/api.js';
import { tellCustomer } from '../lib/facing.js';
import { installed, thisKind } from '../lib/install.js';
import { shrink } from '../lib/photo.js';
import { S, changed, memory, rank, refresh, toast, today } from '../lib/store.js';
import { gbp, need, pence, when } from '../lib/format.js';
import { keep, now } from './customers.jsx';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Area, Buttons, Check, Field, Money, PasswordBox, ProductPick, Row, Select, Table, Ticks } from '../ui/controls.jsx';
import { Speak } from '../ui/Speak.jsx';
import { Qr } from '../screens/Facing.jsx';
import { NewShelf, PriceBoxes } from '../screens/Buying.jsx';
import { cameraLink } from '../screens/Safe.jsx';

/** Close whatever pop-up is open. */
const shut = () => document.querySelector('#dlg [data-close]')?.click();
/** A supplier on this screen. */
const supplier = d => S.data.d.suppliers.find(s => s.id === Number(d.id));
/** Waits for a tablet to join, and shows how to do it. */
function Pairing({ p }) {
  const [on, set] = useState(false); useEffect(() => { let here = true; const t = setInterval(() => api('/screens/show', { id: p.id }).then(r => { if (here && r.joined) { set(true); clearInterval(t); memory.set('screen', p.id); tellCustomer(); } }, () => {}), 1500); return () => { here = false; clearInterval(t); }; }, []);
  return on ? <p><b>Joined.</b> Turn the tablet to face the customer. It follows this till from now on.</p> : <><p>On the tablet, scan this with its camera. Or open {location.host}/#display and type the number.</p><Qr text={`${location.origin}/#display=${p.code}`} label="Code to join the tablet" /><p className="big pair" translate="no">{p.code.slice(0, 4)} {p.code.slice(4)}</p><p className="muted">It works once, for {p.minutes} minutes.</p></>;
}
/** A new shelf: a photo, then boxes. */
function ShelfForm({ photo, keepBoxes }) { const [boxes, set] = useState([]); useEffect(() => keepBoxes(boxes), [boxes]); return <><Field label="Name of the shelf" name="name" required maxLength="60" /><NewShelf photo={photo} boxes={boxes} set={set} /></>; }
/** The boxes for one fridge. */
const FridgeBoxes = ({ i = {} }) => <><Row><Field label="Which fridge" name="name" value={i.name} required maxLength="80" /><Field label="Name of the sensor" name="sensor" value={i.sensor} required maxLength="60" /></Row><Row><Field label="Lowest °C" name="low" value={i.low ?? 0} required /><Field label="Highest °C" name="high" value={i.high ?? 8} required /><Field label="Minutes before the alarm" name="wait" type="number" min="0" max="1440" value={i.wait ?? 30} required /></Row><p className="muted">Use −18 or colder for a freezer. A door is often open for a few minutes, so 30 minutes stops false alarms.</p></>;

Object.assign(A, {
  /** Talk to Stokzo. */
  talk: () => ask({ title: 'Talk to Stokzo', pic: 'people', ok: null, cancel: 'Close', body: <Speak close={shut} /> }),
  /** A customer's question has been answered. */
  askedDone: () => { S.asked = null; changed(); },
  /** Set up the screen that faces the customer. */
  customer: async () => {
    const list = await api('/screens').catch(() => []), v = await ask({ title: 'Customer screen', pic: 'phone', ok: null, cancel: 'Close', body: <><p>The customer sees each item, their savings and the total, and how to pay.</p><div className="stack"><Pick value="here" look="go">A second monitor on this till</Pick><Pick value="tablet">A tablet or another computer</Pick>{rank(S.me.user) > 2 && <Pick value="set">What it shows</Pick>}{list.filter(s => s.joined).map(s => <Pick key={s.id} value={`end:${s.id}`}>Disconnect screen {s.id}{memory.get('screen') === s.id && ', joined to this till'}</Pick>)}</div></> }); if (!v) return;
    if (v === 'here') { open('/#display', 'stokzo-display'); toast('Drag the new window to the customer’s screen'); } else if (v === 'tablet') { const p = await api('/screens', {}); await ask({ title: 'Join a tablet', pic: 'phone', ok: null, cancel: 'Close', body: <Pairing p={p} /> }); } else if (v === 'set') await A.screenSet(); else { const id = Number(v.slice(4)); await api('/screens/end', { id }); if (memory.get('screen') === id) memory.drop('screen'); toast('Disconnected'); }
  },
  /** What the customer screen offers. */
  screenSet: async () => { const s = await now('screen'); return ask({ title: 'What customers see', pic: 'phone', body: <><Field label="Words of welcome" name="words" value={s.words} maxLength="80" placeholder="Welcome" /><Ticks legend="Customers can" tall options={[['offers', 'See offers while they wait. Never tobacco, vapes or lottery', s.offers], ['points', 'Type their phone number for points', s.points], ['receipts', 'Ask for an emailed receipt, or none', s.receipts], ['charity', 'Round up for charity', s.charity]]} /><p className="muted">For charity, also switch on "Charity" in Customers, Services settings. The money is counted apart from your sales, so you can pass it on.</p></>, save: f => keep('screen', { words: f.words, offers: !!f.offers, points: !!f.points, receipts: !!f.receipts, charity: !!f.charity }) }); },
  /** Alerts on this phone or computer. */
  alerts: async () => {
    if (!canAlert()) return ask({ title: 'Alerts', pic: 'phone', ok: null, cancel: 'Close', body: <p>{thisKind() === 'apple' && !installed() ? 'On an iPhone or iPad, put Stokzo on your Home Screen first: press Share, then Add to Home Screen. Open it from there and come back here.' : 'This browser cannot show alerts. Use Chrome, Edge, Firefox or Safari.'}</p> });
    const v = await api('/alerts'), here = await alertNow(), mine = here && v.devices.find(d => Math.abs(Date.parse(d.at) - (memory.get('alertAt') ?? 0)) < 864e5) || null, first = !v.devices.length, on = mine?.kinds ?? (here ? v.devices.at(-1)?.kinds : null) ?? v.kinds.map(k => k.key);
    const r = await ask({ title: 'Alerts on this device', pic: 'phone', ok: here && !first ? 'Save' : 'Turn on', body: <><p>They arrive even when Stokzo is closed.</p><Ticks legend="Tell me when" tall options={v.kinds.map(k => [k.key, k.title, on.includes(k.key)])} />{here && !first && <Pick value="off" look="stop">Turn off on this device</Pick>}{v.devices.length > 0 && <p className="muted">On for: {v.devices.map(d => d.device || 'a device').join(', ')}.</p>}</>, save: async f => { const kinds = v.kinds.map(k => k.key).filter(k => f[k]); if (!kinds.length) throw new Error('Tick at least one'); await api('/alerts', { address: await alertAddress(v.key), kinds }); memory.set('alertAt', Date.now()); toast('Alerts are on. A test is on its way'); } }); if (r === 'off') { await alertStop(); toast('Alerts are off on this device'); }
  },

  /* Buying */
  /** Make one order for each stop. */
  tripOrder: async () => { const { best } = S.data.d, r = await api('/trip/order', { lines: best.lines.map(l => ({ supplierId: l.supplierId, productId: l.id, qty: l.packs * l.pack })) }); toast(`${r.orders.length} order${r.orders.length === 1 ? '' : 's'} made. Send ${r.orders.length === 1 ? 'it' : 'them'} from Orders`); A.go({ view: 'orders' }); },
  /** Copy the list to take along. */
  tripPrint: async () => { const { best, suppliers } = S.data.d; await navigator.clipboard.writeText(best.stops.map(id => `${suppliers.find(s => s.id === id).name}\n${best.lines.filter(l => l.supplierId === id).map(l => `${l.packs} x ${l.name}${l.pack > 1 ? ` (${l.pack} in a pack)` : ''}, ${gbp(l.spend)}`).join('\n')}`).join('\n\n')); toast('Copied. Paste it into a message to yourself'); },
  /** What one more stop is worth. */
  tripStop: () => ask({ title: 'One more stop', pic: 'van', ok: 'Work it out again', body: <Money label="Your time and fuel for each extra stop" name="stop" value={S.data.d.stopCost} required />, save: f => { S.stopCost = pence(f.stop); refresh(); } }),
  /** Add a price seen somewhere. */
  tripPrice: d => ask({ title: 'Add a price', pic: 'receipt', body: <><ProductPick /><Row><PriceBoxes suppliers={S.data.d.suppliers} at={Number(d.id)} /></Row><Row><Money label="Price of the pack, without VAT" name="price" required /><Field label="Seen on" name="seenOn" type="date" value={today()} max={today()} required /></Row></>, save: async f => { await api('/trip/price', { productId: need(f.productId, 'Choose a product'), supplierId: Number(f.supplierId), pack: Number(f.pack), price: pence(f.price, 'Price'), seenOn: f.seenOn }); toast('Saved'); refresh(); } }),
  /** Load a whole price list. */
  tripList: d => ask({ title: `Prices from ${supplier(d).name}`, pic: 'receipt', ok: 'Load it', body: <><p>A spreadsheet file (CSV) with a price, a pack size, and a barcode or name in each row.</p><label className="field"><span>File</span><input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" /></label><Area label="Or paste it here" name="text" rows={5} /></>, save: async f => { const text = f.file?.size ? await f.file.text() : f.text; if (!text.trim()) throw new Error('Choose a file, or paste the list'); const r = await api('/trip/list', { supplierId: Number(d.id), text }); toast(`${r.matched} prices matched your products${r.unknown ? `. ${r.unknown} are things you do not sell` : ''}${r.bad ? `. ${r.bad} rows made no sense` : ''}`); refresh(); } }),
  /** Fetch a wholesaler's prices now. */
  tripAsk: async d => { const r = await api('/trip/ask', { supplierId: Number(d.id) }); toast(r.said); refresh(); },
  /** Connect a wholesaler's own system. */
  tripLink: d => { const s = supplier(d), l = s.link ?? {}; return ask({ title: `Connect ${s.name}`, pic: 'van', ok: 'Save and try', body: <><p>Only if {s.name} has agreed and given you these. Without them, use Load a list, and send orders by email.</p><Field label="Address for prices" name="pricesUrl" type="url" value={l.pricesUrl} placeholder="https://" /><Field label="Address for orders" name="ordersUrl" type="url" value={l.ordersUrl} placeholder="https://" /><Row><Field label="Your account number" name="account" value={l.account} /><Field label={l.key ? 'Key (saved. Empty keeps it)' : 'Key'} name="key" type="password" autoComplete="off" /></Row>{s.link && <Check name="remove">Disconnect this supplier</Check>}<PasswordBox /></>, save: async f => { const r = await api('/trip/link', { ...f, supplierId: s.id, remove: !!f.remove }); toast(r.said ?? 'Saved'); refresh(); } }); },
  /** Teach it a shelf. */
  shelfNew: async () => { const f = await ask({ title: 'A full shelf', pic: 'empty', ok: 'Next', body: <><p>Fill the shelf, stand straight in front of it, and take a photo. Remember where you stood.</p><label className="field"><span>Photo</span><input type="file" name="file" accept="image/*" capture="environment" required /></label></>, save: async v => ({ photo: await shrink(v.file, S.data.d.photoBytes) }) }); if (!f) return; let boxes = []; await ask({ title: 'What is on it?', pic: 'empty', wide: true, body: <ShelfForm photo={f.photo} keepBoxes={b => { boxes = b; }} />, save: async v => { if (!boxes.length) throw new Error('Draw a box round at least one product'); if (boxes.some(b => !b.productId)) throw new Error('Choose a product for each box'); await api('/shelves', { name: v.name, photo: f.photo, boxes }); toast('Saved'); refresh(); } }); },
  /** Forget a shelf. */
  shelfDrop: async d => { if (await ask({ title: 'Remove this shelf?', pic: 'empty', ok: 'Remove', body: <p>Its photo is deleted too.</p> })) { await api('/shelves/remove', { id: Number(d.id) }); toast('Removed'); refresh(); } },

  /* Safety */
  /** Add a fridge with a sensor. */
  fridgeNew: () => ask({ title: 'Add a sensor', pic: 'count', body: <FridgeBoxes />, save: async f => { await api('/checks', { name: f.name, part: 'open', kind: 'temperature', low: f.low, high: f.high, sensor: f.sensor, wait: Number(f.wait) }); toast('Saved. Now give the sensor its address'); refresh(); } }),
  /** Change one. */
  fridgeEdit: async d => { const i = S.data.d.list.find(x => x.id === Number(d.id)), { items } = await api('/checks'), c = items.find(x => x.id === i.id); return ask({ title: i.name, pic: 'count', body: <><FridgeBoxes i={i} /><Check name="stop">Take the sensor off</Check></>, save: async f => { await api('/checks', { id: i.id, name: f.name, part: c.part, kind: 'temperature', low: f.low, high: f.high, sensor: f.stop ? '' : f.sensor, wait: Number(f.wait) }); toast('Saved'); refresh(); } }); },
  /** The address a sensor sends to. */
  fridgeKey: async () => { const r = await ask({ title: 'The address for your sensors', pic: 'shield', ok: 'Make the address', body: <><p>One address works for every sensor in this shop. It can only send in temperatures.</p><PasswordBox /></>, save: f => api('/keys', { name: 'Fridge sensors', password: f.password, scopes: ['temperatures:write'] }) }); if (!r) return; const at = `${location.origin}/api/hooks/temperature/${r.key}?sensor=NAME&temp=VALUE`; await ask({ title: 'Copy this now', pic: 'shield', ok: 'I have saved it', cancel: null, wide: true, body: <><p>In the sensor’s own app, look for "webhook", "action" or "URL". Paste this, put the sensor’s name instead of NAME, and its temperature field instead of VALUE.</p><p className="key">{at}</p><Buttons><button type="button" onClick={() => navigator.clipboard.writeText(at).then(() => toast('Copied'))}>Copy</button></Buttons><p className="muted">It is shown once. If it ever leaks, switch the key off in Set up.</p></> }); refresh(); },
  /** Tell it about the cameras. */
  camerasSet: async () => { const c = await now('cameras'), rows = [...c.list, {}, {}].slice(0, 16); return ask({ title: 'Cameras', pic: 'security', wide: true, body: <><p>Stokzo never gets your video. It opens your own recorder at the right second, on this device. Leave the address empty and it shows the exact time to type into the recorder instead.</p><Field label="Address of the recorder’s playback page (optional)" name="address" value={c.address} placeholder="http://192.168.1.50/play?cam={camera}&start={start}" /><p className="muted">{'Put {camera} where the camera’s name goes, and {start}, {end}, {time} or {iso} where the time goes. Your installer can tell you the address.'}</p><Table whole heads={['Name', 'Name in the recorder', 'It sees']} rows={rows.map((x, i) => [<input name={`n${i}`} defaultValue={x.name ?? ''} aria-label={`Camera ${i + 1}, name`} maxLength="40" />, <input name={`i${i}`} defaultValue={x.id ?? ''} aria-label={`Camera ${i + 1}, name in the recorder`} maxLength="60" />, <select name={`s${i}`} defaultValue={x.sees ?? 'till'} aria-label={`Camera ${i + 1}, what it sees`}>{[['till', 'The till'], ['door', 'The door'], ['shelves', 'The shelves'], ['stockroom', 'The stockroom']].map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>])} /><p className="muted">You must have a sign that says cameras are in use. There are words for one in Plan and terms, Notices for your shop.</p></>, save: f => keep('cameras', { address: f.address.trim(), list: rows.map((_, i) => ({ name: f[`n${i}`].trim(), id: f[`i${i}`].trim(), sees: f[`s${i}`] })).filter(x => x.name) }) }); },
  /** See one moment on camera. */
  watch: async d => {
    const { cameras: c, before, after, list } = S.data.d, m = list[Number(d.i)], cams = [...c.list].sort((a, b) => (b.sees === m.sees) - (a.sees === m.sees)), from = new Date(Date.parse(m.at) - before * 1000), clock = from.toLocaleString('en-GB', { timeZone: S.me.shop.timezone, dateStyle: 'medium', timeStyle: 'medium' }); if (!cams.length) return ask({ title: m.title, pic: 'security', ok: null, cancel: 'Close', body: <><p>Look at your recorder from:</p><p className="big">{clock}</p><p className="muted">Connect your cameras to open it with one press.</p></> });
    const v = await ask({ title: m.title, pic: 'security', ok: null, cancel: 'Close', body: <><p>{when(m.at)}{m.by && `, ${m.by}`}. Video from <b>{clock}</b>.</p><div className="stack">{cams.map((x, i) => <Pick key={x.name} value={String(i)} look={i ? '' : 'go'}>{x.name}</Pick>)}</div><p className="muted">Opening a camera is written in the records.</p></> }); if (v == null) return; const cam = cams[Number(v)]; await api('/moments/looked', { camera: cam.name, why: m.title, at: clock }); if (c.address) open(cameraLink(c.address, cam, m.at, before, after), '_blank', 'noopener'); else await ask({ title: cam.name, pic: 'security', ok: null, cancel: 'Close', body: <><p>In your recorder, open {cam.id || cam.name} at:</p><p className="big">{clock}</p></> });
  },
  /** Choose the kind of claim. */
  claimKind: d => { S.claimKind = d.kind; refresh(); },

  /* Plan and terms */
  /** Start paying, on the payment company's page. */
  planStart: d => { const { p, t } = S.data, x = p.plans.find(y => y.key === d.plan); if (t.due.length) return A.termsAccept(); return ask({ title: `${x.name} plan`, pic: 'receipt', ok: 'Go to payment', body: <><p>{gbp(x.pence * p.shops)} a month {p.vat}, for {p.shops} shop{p.shops === 1 ? '' : 's'}.{p.trialLeft > 0 && ` Nothing is taken for the ${p.trialLeft} days left of your trial.`} You can cancel at any time.</p><p className="muted">You finish on our payment company’s own page.</p><PasswordBox /></>, save: async f => { location.href = (await api('/plan/start', { plan: x.key, password: f.password })).url; } }); },
  /** Change a card, see invoices or cancel. */
  planManage: async () => { location.href = (await api('/plan/manage', {})).url; },
  /** Pay for the number of shops there are now. */
  planShops: () => { const { p } = S.data, x = p.plans.find(y => y.key === p.key); return ask({ title: 'Shops on your plan', pic: 'van', ok: 'Agree', body: <><p>You have {p.shops} shop{p.shops === 1 ? '' : 's'}.{x && ` That is ${gbp(x.pence * p.shops)} a month ${p.vat}.`} The rest of this month is worked out to the day.</p><PasswordBox /></>, save: async f => { await api('/plan/shops', { shops: p.shops, password: f.password }); toast('Your plan is up to date'); refresh(); } }); },
  /** Read and accept the terms. */
  termsAccept: async () => { const t = await api('/terms'); if (!t.due.length) return toast('Nothing to accept'); return ask({ title: 'Terms for your business', pic: 'shield', ok: 'Accept', body: <><p>Please read these. They open in a new page.</p><ul className="plainlist">{t.due.map(x => <li key={x.key}><a href={`/#legal=${x.key}`} target="_blank" rel="noopener">{x.title}</a></li>)}</ul><Check name="agree">I have read them, and I accept them for {S.me.shop.name}’s business</Check></>, save: async f => { await api('/terms', { version: t.version, agree: !!f.agree }); await reloadMe(); toast('Thank you. Saved in your records'); refresh(); } }); },
});
