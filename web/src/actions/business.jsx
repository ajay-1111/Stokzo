// Everything the buttons on offers, the rota, shops and privacy do.
import { useState } from 'react';
import { A } from '../lib/actions.js';
import { api, load, refreshProducts, reloadMe } from '../lib/api.js';
import { S, daysAgo, memory, refresh, toast, today } from '../lib/store.js';
import { clockTime, many, mondayOf, need, pence, shiftDate } from '../lib/format.js';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Area, Check, Choices, Field, Money, ProductPick, Row, Select, Ticks } from '../ui/controls.jsx';
import { find as findIn } from '../../../shared/search.js';
import { WORDS, dateAt } from '../screens/Business.jsx';
import { pickLines } from './stock.jsx';

/** Tick the products in an offer, with a box to find them. */
function OfferProducts({ ids }) {
  const [find, set] = useState(''), fits = new Set(findIn(find, S.products).items.map(p => p.id));
  return <><label className="field"><span>Find products</span><input name="find" value={find} onChange={e => set(e.target.value)} autoComplete="off" /></label><Ticks tall legend="Products in the offer" options={S.products.map(p => [`d${p.id}`, p.name, ids?.includes(p.id), !fits.has(p.id)])} /></>;
}
/** The moment when it is this date and time at the shop, whatever zone this device is in. */
const atShop = (date, time) => { const u = new Date(`${date}T${time}:00Z`), real = new Date(u.toLocaleString('en-US', { timeZone: S.me.shop.timezone }) + ' UTC'); return new Date(2 * u - real).toISOString(); };

Object.assign(A, {
  /** Add or change an offer. */
  deal: d => {
    const o = S.data.deals?.find(x => x.id === Number(d.id)) ?? {};
    return ask({ title: o.id ? 'Change offer' : 'Add an offer', pic: 'basket', body: <><Field label="Name on the till and receipt" name="name" value={o.name} required maxLength="60" placeholder="Any 3 for £5" /><Row><Field label="How many" name="qty" value={o.qty ?? 3} type="number" min="2" max="24" required /><Money label="Price for all of them" name="price" value={o.price} required /></Row><Row><Field label="First day (optional)" name="startsOn" value={o.startsOn} type="date" /><Field label="Last day (optional)" name="endsOn" value={o.endsOn} type="date" /></Row><OfferProducts ids={o.productIds} />{o.id && <Check name="active" on={o.active}>This offer is running</Check>}</>,
      save: async f => { const productIds = S.products.filter(p => f[`d${p.id}`]).map(p => p.id); if (!productIds.length) throw new Error('Tick the products in the offer'); await api('/deals', { id: o.id, name: f.name, qty: Number(f.qty), price: pence(f.price, 'Price'), startsOn: f.startsOn || null, endsOn: f.endsOn || null, productIds, active: o.id ? !!f.active : true }); await reloadMe(); toast('Offer saved'); refresh(); } });
  },
  /** Send stock to another shop. */
  moveNew: async () => { const s = await ask({ title: 'Send stock to a shop', pic: 'van', ok: 'Choose products', body: <Select label="Where to?" name="toShop" options={S.me.shops.filter(x => x.id !== S.me.shop.id).map(x => [x.id, x.name])} /> }); if (!s) return; const lines = await pickLines('What is going?', { finish: 'Send it' }); if (!lines) return; await api('/transfers', { toShop: Number(s.toShop), lines }); toast('On its way. They accept it at the other shop.'); refresh(); },
  /** Accept stock from another shop, or take back what was sent. */
  moveDone: async d => {
    const id = Number(d.id), r = await api('/transfers/finish', { id });
    if (r.unknown && !await ask({ title: 'Which of your products are these?', pic: 'scanner', ok: 'Accept', body: <><p>These are not on this shop’s system yet. Match them, or add them in Stock first.</p>{r.unknown.map(u => <ProductPick key={u.productId} label={`${u.qty} x ${u.name}`} name={`m${u.productId}`} />)}</>, save: async f => { const x = await api('/transfers/finish', { id, match: Object.fromEntries(r.unknown.map(u => [u.productId, need(f[`m${u.productId}`], `Match ${u.name}`)])) }); if (x.unknown) throw new Error('Match every line'); } })) return;
    toast('Stock updated'); await refreshProducts(); refresh();
  },
  /** Move to another week. */
  week: d => { S.week = Number(d.by) ? shiftDate(S.week, Number(d.by)) : mondayOf(today()); refresh(); },
  /** Repeat last week's shifts in this one. */
  weekCopy: async () => { const r = await api('/rota/copy', { to: S.week }); toast(`${many(r.added, 'shift')} copied${r.skipped ? `, ${r.skipped} skipped because of a clash or holiday` : ''}`); refresh(); },
  /** Add, change or remove a shift. */
  shift: async d => {
    const s = S.data.shifts.find(x => x.id === Number(d.id)) ?? {};
    const r = await ask({ title: s.id ? 'Change shift' : 'Add a shift', pic: 'hours', body: <><Select label="Who" name="userId" options={S.me.team.map(t => [t.id, t.name])} value={s.userId} /><Field label="Day" name="day" value={s.id ? dateAt(s.startsAt) : S.week > today() ? S.week : today()} type="date" required /><Row><Field label="Starts" name="from" value={s.id ? clockTime(s.startsAt) : '09:00'} type="time" required /><Field label="Finishes" name="to" value={s.id ? clockTime(s.endsAt) : '17:00'} type="time" required /></Row><Field label="Note (optional)" name="note" value={s.note} maxLength="100" />{s.id && <Pick value="remove" look="stop">Remove this shift</Pick>}</>,
      save: async f => { await api('/rota', { id: s.id, userId: Number(f.userId), startsAt: atShop(f.day, f.from), endsAt: atShop(f.to > f.from ? f.day : shiftDate(f.day, 1), f.to), note: f.note }); } });
    if (r === 'remove') await api('/rota/remove', { id: s.id }); if (r) { toast('Rota saved'); refresh(); }
  },
  /** Approve a holiday, checking the allowance. */
  leaveYes: async d => { const id = Number(d.id); let r; try { r = await api('/leave', { id, approve: true }); } catch (e) { if (e.code !== 'over') throw e; if (!await ask({ title: 'Over their allowance', pic: 'hours', ok: 'Approve anyway', body: <p>{e.message}.</p> })) return; r = await api('/leave', { id, approve: true, anyway: true }); } toast(r.clashes ? `Approved. ${many(r.clashes, 'shift')} in that time still need covering.` : 'Holiday approved'); refresh(); },
  /** Decline a holiday. */
  leaveNo: async d => { await api('/leave', { id: Number(d.id), approve: false }); toast('Holiday declined'); refresh(); },
  /** Ask for time off. */
  leaveAsk: async () => { const l = await api('/my/leave'); await ask({ title: 'Ask for time off', pic: 'hours', ok: 'Send request', body: <><p>You have {l.left} of {l.allowance} days left this year.</p><Row><Field label="First day" name="from" type="date" required /><Field label="Last day" name="to" type="date" required /></Row><Row><Field label="Working days it uses" name="days" type="number" min="1" required /><Select label="Type" name="kind" options={[['holiday', 'Paid holiday'], ['unpaid', 'Unpaid']]} /></Row></>, save: async f => { await api('/my/leave', { ...f, days: Number(f.days) }); toast('Sent to your manager'); refresh(); } }); },
  /** Withdraw your own request. */
  leaveStop: async d => { await api('/my/leave/cancel', { id: Number(d.id) }); toast('Request withdrawn'); refresh(); },

  /** Work in another of your shops. */
  shopOpen: async d => { if (S.basket.length || S.queue.length) return toast('Finish this shop’s sales first'); await api('/shops/open', { id: Number(d.id) }); memory.set('parked', S.parked = []); S.lastSales = null; await load(); refresh(); toast(`You are now in ${S.me.shop.name}`); },
  /** Choose a shop from your name at the top. */
  shopPick: async () => { const id = await ask({ title: 'Which shop?', pic: 'van', ok: null, cancel: 'Close', body: <div className="stack">{S.me.shops.map(s => <Pick key={s.id} value={s.id}>{s.name}{s.id === S.me.shop.id && ' (here)'}</Pick>)}</div> }); if (id && Number(id) !== S.me.shop.id) await A.shopOpen({ id }); },
  /** Add another shop. */
  shopNew: async () => { const r = await ask({ title: 'Add a shop', pic: 'van', ok: 'Add shop', body: <><Field label="Shop name" name="name" required maxLength="80" /><Select label="Where is it?" name="nation" options={S.me.rules.nations.map(n => [n, WORDS[n]])} value={S.me.shop.nation} /></>, save: f => api('/shops', f) }); if (r) { toast('Shop added. Open it to set it up.'); await reloadMe(); refresh(); } },
  /** Let somebody from another shop work here, or stop them. */
  access: async d => { await api('/access', { userId: Number(d.id), allowed: !!d.on }); toast('Access changed'); refresh(); },

  /** Write down a data request that came by phone, letter or email. */
  request: () => ask({ title: 'Write down a request', pic: 'shield', body: <><p>Anyone can ask in any way, even in a chat at the counter. You usually have {S.me.rules.replyDays} days.</p><Choices legend="What do they want?" name="kind" options={['access', 'correct', 'erase', 'object', 'complaint'].map(k => [k, WORDS[k]])} /><Field label="Who is asking?" name="person" maxLength="200" /><Area label="What they said" name="detail" maxLength="4000" required /><Field label="When it arrived" name="receivedAt" value={daysAgo(0)} type="date" required /></>, save: async f => { await api('/privacy/requests', { ...f, receivedAt: f.receivedAt === today() ? null : f.receivedAt }); toast('Saved. The clock is running.'); refresh(); } }),
  /** Record lost or stolen data. */
  breach: () => ask({ title: 'Record a data breach', pic: 'warning', ok: `Start the ${S.me.rules.breachHours} hours`, body: <><p>Examples: a lost tablet, a payslip sent to the wrong person, or somebody else using an account.</p><Area label="What happened, whose data, and what you have done so far" name="detail" rows={4} maxLength="4000" required /><Field label="When you found out" name="receivedAt" type="datetime-local" /><p>If an account is involved, also sign everyone out in Set up.</p></>, save: async f => { await api('/privacy/requests', { kind: 'breach', detail: f.detail, receivedAt: f.receivedAt ? new Date(f.receivedAt).toISOString() : null }); toast(`Recorded. You have ${S.me.rules.breachHours} hours.`); refresh(); } }),
  /** Note that somebody was told their request arrived. */
  requestSeen: async d => { await api('/privacy/requests/update', { id: Number(d.id) }); toast('Marked as acknowledged'); refresh(); },
  /** Close a request with what was done. */
  requestDone: d => ask({ title: 'Close this request', pic: 'done', ok: 'Close it', body: <Area label="What was done?" name="outcome" maxLength="4000" required />, save: async f => { await api('/privacy/requests/update', { id: Number(d.id), outcome: f.outcome }); toast('Closed'); refresh(); } }),
  /** Change what the privacy notice says about this shop. */
  notice: () => ask({ title: 'Privacy notice', pic: 'shield', body: <><Field label="Who people can contact about their data" name="contact" value={S.data.privacy.contact} maxLength="200" placeholder="privacy@yourshop.co.uk" /><Area label="Anything else to tell people, such as cameras in the shop" name="extra" rows={4} maxLength="2000" value={S.data.privacy.extra} /></>, save: async f => { await api('/settings', { key: 'privacy', value: f }); toast('Notice saved'); refresh(); } }),
  /** Ask the owner about your own data. */
  myRequest: () => ask({ title: 'About my data', pic: 'shield', ok: 'Send', body: <><Choices legend="What would you like?" name="kind" options={['correct', 'erase', 'object', 'complaint'].map(k => [k, WORDS[k]])} /><Area label="Tell the owner more" name="detail" maxLength="4000" required /></>, save: async f => { const r = await api('/my/privacy', f); toast(`Sent. You should hear back within ${r.days} days.`); } }),
});
