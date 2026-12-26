// What the business pays for Stokzo, and the terms it agreed to.
import { api } from '../lib/api.js';
import { S } from '../lib/store.js';
import { day, gbp, many, when } from '../lib/format.js';
import { Act, Buttons, Panel, Table, Top } from '../ui/controls.jsx';
import { loaded } from './loaded.jsx';

const HOW = { trial: 'Free trial', paying: 'Paid', late: 'Payment needed', free: 'Free', leaving: 'Ended' };
/** The screen. */
export const Plan = loaded(async () => { const [p, t] = await Promise.all([api('/plan'), api('/terms')]); return { p, t }; }, ({ p, t }) => {
  const line = !p.on ? 'Payments are not switched on yet, so you are not being charged.' : p.lateSince ? `A payment did not go through. Your tills keep working. Please put it right by ${day(new Date(Date.parse(p.lateSince) + p.graceDays * 864e5).toISOString().slice(0, 10))}.` : p.paying ? `${p.plan}, ${gbp(p.pence)} a month ${p.vat}.${p.endsOn ? ` It ends on ${day(p.endsOn)}.` : p.renewsOn ? ` Next payment ${day(p.renewsOn)}.` : ''}` : p.trialLeft ? `Free for ${many(p.trialLeft, 'more day', 'more days')}.` : 'Choose a plan to carry on.';
  return <><Top title="Plan and terms" pic="receipt" line={line}>{p.canManage && <Act act="planManage" look="go">Change or cancel</Act>}</Top>
    {p.on && !p.paying && <div className="cols">{p.plans.map(x => <Panel key={x.key} title={x.name} tint={x.fits}><div className="big">{gbp(x.pence)}</div><p>for each shop, each month, {p.vat}</p><p>{x.about}</p>{x.fits ? <><p className="muted">You have {many(p.shops, 'shop')}, so {gbp(x.pence * p.shops)} a month.</p><Act act="planStart" plan={x.key} look="go">Choose {x.name}</Act></> : <p className="muted">From {x.leastShops} shops.</p>}</Panel>)}</div>}
    {p.on && p.paying && <Panel title="Your plan"><Table whole heads={['What', 'Now']} rows={[['Plan', p.plan], ['How it stands', HOW[p.standing]], ['Shops', p.shops]]} /><Buttons><Act act="planShops">Pay for the shops I have now</Act></Buttons><p className="muted">Cards, bank details and invoices are on our payment company’s page. Stokzo never sees your card.</p></Panel>}
    <Panel title="Terms and privacy" pic="shield">{t.draft ? <p>These are still drafts, so there is nothing to accept yet. You can read them.</p> : t.due.length ? <><p><b>Please read and accept: {t.due.map(x => x.title).join(' and ')}.</b></p><Act act="termsAccept" look="go">Read and accept</Act></> : <p>You have accepted the current terms.</p>}<ul className="plainlist">{t.pages.map(x => <li key={x.key}><a href={x.key === 'privacy' ? '/#privacy' : `/#legal=${x.key}`} target="_blank" rel="noopener">{x.title}</a> <span className="muted">{x.about}</span></li>)}</ul>
      {t.list.length > 0 && <Table heads={['Accepted', 'Version', 'By', 'When']} rows={t.list.map(a => [a.title, a.version, a.name, when(a.at)])} />}</Panel></>;
});
