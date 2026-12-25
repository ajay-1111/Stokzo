// Everything the Customers screen and its settings do.
import { A } from '../lib/actions.js';
import { api, reloadMe } from '../lib/api.js';
import { S, refresh, toast } from '../lib/store.js';
import { gbp, when } from '../lib/format.js';
import { Pick, ask } from '../ui/Dialog.jsx';
import { Check, Field, PasswordBox, Row, Table, Ticks } from '../ui/controls.jsx';
import { join } from './till.jsx';

/** The customer or card a button is about. */
const pickOne = (list, d) => S.data[list].list.find(x => x.id === Number(d.id));
/** Read a whole number from a box. */
const whole = (v, name) => { const n = Number(v); if (!Number.isInteger(n)) throw new Error(`${name} should be a whole number`); return n; };
/** Save one group of settings and show the result. */
const keep = async (key, value) => { await api('/settings', { key, value }); await reloadMe(); toast('Saved'); refresh(); };
/** One group of settings, as it is now. */
const now = async key => (await api('/settings'))[key];
/** Add or take away points, with a reason. */
const points = c => ask({ title: `${c.name}’s points`, pic: 'people', body: <><p>They have {c.points} now.</p><Field label="Add (or take away, with a minus)" name="points" type="number" required /><Field label="Reason" name="note" required maxLength="200" /></>, save: async f => { const r = await api('/customers/points', { id: c.id, points: whole(f.points, 'Points'), note: f.note }); toast(`${c.name} has ${r.points} points`); refresh(); } });
/** Remove a customer's details because they asked. */
const erase = async c => { if (await ask({ title: `Remove ${c.name}?`, pic: 'shield', ok: 'Remove for good', body: <><p>Their name, contact details, card and points are deleted now and cannot be brought back. Their purchases stay without a name, because tax records must be whole.</p><PasswordBox /></>, save: f => api('/customers/erase', { id: c.id, password: f.password }) })) { toast('Removed'); refresh(); } };

Object.assign(A, {
  /** Change somebody's details. */
  customerEdit: async d => { if (await join(pickOne('people', d))) { toast('Saved'); refresh(); } },
  /** The things done less often for one customer. */
  customerMore: async d => { const c = pickOne('people', d), next = await ask({ title: c.name, pic: 'people', ok: null, cancel: 'Close', body: <div className="stack"><Pick value="points">Add or take away points</Pick><a className="btn" href={`/api/customers/${c.id}/data`} download>Download everything kept about them</a><Pick value="erase">Remove their details</Pick></div> }); if (next) await (next === 'points' ? points : erase)(c); },
  /** What happened to one gift card. */
  giftStory: async d => { const g = pickOne('gifts', d), W = { sold: 'Sold', topped_up: 'Topped up', spent: 'Spent', refund: 'Refund put back', taken_back: 'Taken back' }, rows = await api(`/gifts/history?id=${g.id}`); await ask({ title: `Gift card ending ${g.last4}`, pic: 'card', ok: null, cancel: 'Close', body: <Table heads={['When', 'What', '#Amount', 'Who']} rows={rows.map(r => [when(r.at), W[r.reason], gbp(r.amount), r.name])} /> }); },
  /** Stop a lost card, or allow it again. */
  giftBlock: async d => { const g = pickOne('gifts', d); if (!d.blocked || await ask({ title: `Stop the card ending ${g.last4}?`, pic: 'card', ok: 'Stop it', body: <p>It cannot be spent until you allow it again. The {gbp(g.balance)} on it is kept.</p> })) { await api('/gifts/block', { id: g.id, blocked: !!d.blocked }); toast(d.blocked ? 'Stopped' : 'It can be used again'); refresh(); } },
  /** How points work in this shop. */
  loyaltySet: async () => { const s = await now('loyalty'); return ask({ title: 'Loyalty points', pic: 'people', body: <><Check name="on" on={s.on}>Give points in this shop</Check><Row><Field label="Points for each £1 spent" name="perPound" type="number" min="1" max="100" value={s.perPound} required /><Field label="Each point is worth (pence)" name="worth" type="number" min="1" max="100" value={s.worth} required /></Row><Field label="Fewest points that can be used" name="least" type="number" min="1" value={s.least} required /><p className="muted">Tobacco and vapes never earn points or take them.</p></>, save: f => keep('loyalty', { on: !!f.on, perPound: whole(f.perPound, 'Points'), worth: whole(f.worth, 'Pence'), least: whole(f.least, 'Fewest points') }) }); },
  /** Whether this shop sells gift cards. */
  giftSet: async () => { const s = await now('gifts'); return ask({ title: 'Gift cards', pic: 'card', body: <><Check name="on" on={s.on}>Sell and take gift cards</Check><Field label="Months a card lasts" name="months" type="number" min="12" max="120" value={s.months} required /><p className="muted">The end date is printed with each new card. Buying one adds no VAT and no sale. Both count when it is spent.</p></>, save: f => keep('gifts', { on: !!f.on, months: whole(f.months, 'Months') }) }); },
  /** Which services this shop offers, and its share. */
  servicesSet: async () => {
    const s = await now('services'), all = Object.entries(S.me.rules.services); return ask({ title: 'Lottery and services', pic: 'receipt', body: <><Ticks legend="This shop offers" options={all.map(([k, v]) => [`s_${k}`, `${v.label} (${v.company})`, s.on.includes(k)])} /><p>Your share of each, as a percentage. Copy it from your contract. Leave empty if there is none.</p>{all.map(([k, v]) => <Field key={k} label={v.label} name={`c_${k}`} value={s.commission[k] ? s.commission[k] / 100 : ''} type="number" step="0.01" min="0" max="100" />)}</>,
      save: f => keep('services', { on: all.map(x => x[0]).filter(k => f[`s_${k}`]), commission: Object.fromEntries(all.map(([k]) => [k, Math.round(Number(f[`c_${k}`] || 0) * 100)])) }) });
  },
});
