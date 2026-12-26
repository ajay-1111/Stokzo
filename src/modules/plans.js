// What a business pays for Stokzo: choosing a plan, changing it, and what the payment company says about it. A till is never switched off by this code.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { gbp } from '../shared/Money.js';
import { addDays, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard } from '../shared/Guard.js';
import { billing } from '../integrations/billing.js';
import { addressOf, queueEmail } from './notify.js';
import { tellPhones } from './push.js';
import { legalDue } from './legal.js';

const C = config.plans;
/** The payment company, with our keys from the environment. */
const company = http => ({ plugin: billing.get(C.provider), o: { key: process.env.STRIPE_KEY, hookSecret: process.env.STRIPE_WEBHOOK_SECRET, http } });
/** The plans this many shops may choose. */
const fitting = shops => { const l = C.list.filter(p => shops >= (p.leastShops ?? 1)); return l; };
/** The owner's plan, and what they could choose. */
export async function myPlan({ db }) { const p = await db.get('SELECT * FROM my_plan()'), trialEnds = addDays(p.since.slice(0, 10), C.trialDays), today = new Date().toISOString().slice(0, 10); return { on: C.provider !== 'none', vat: C.vat, plan: p.plan, key: p.plan_key, pence: p.pence, standing: p.standing, renewsOn: p.renews_on, endsOn: p.ends_on, lateSince: p.late_since, graceDays: C.graceDays, shops: p.shops, canManage: p.has_customer, paying: ['active', 'trialing', 'past_due'].includes(p.paid_state), trialEnds, trialLeft: Math.max(0, Math.round((Date.parse(trialEnds) - Date.parse(today)) / 864e5)), plans: C.list.map(x => ({ ...x, fits: fitting(p.shops).includes(x) })) }; }
/** This business's row on the desk's list. */
const accountOf = (db, org) => db.desk(() => db.get('SELECT * FROM support_accounts WHERE org_id=?', org));
/** Start paying. The owner finishes on the payment company's page. */
export async function startPlan({ db, shop, org, user, appUrl, http }, b) {
  await Guard.password(db, user, b.password); const now = await myPlan({ db }); if (!now.on) fail('closed', 'Payments are not switched on yet. You are not being charged.', 409); if (now.paying) fail('done', 'You already have a plan. Use Change or cancel instead.', 409); if ((await legalDue(db)).length) fail('terms', 'Read and accept the terms first', 409);
  const plan = fitting(now.shops).find(p => p.key === b.plan) ?? fail('invalid', 'Choose a plan'), a = await accountOf(db, org), { plugin, o } = company(http); let url; try { url = await plugin.begin(o, { org, plan, shops: now.shops, email: addressOf(db, user), customer: a?.customer_ref, trialDays: now.trialLeft, back: appUrl, once: `plan-${org}-${plan.key}-${now.shops}-${new Date().toISOString().slice(0, 13)}` }); } catch (e) { fail('billing', `The payment page did not open: ${e.message}`, 409); } await audit(db, shop.id, user.id, 'plan_started', plan.key); return { url };
}
/** Open the page for a new card, invoices, or cancelling. */
export async function managePlan({ db, org, appUrl, http }) { const a = await accountOf(db, org); if (!a?.customer_ref) fail('missing', 'There is no payment set up yet', 404); const { plugin, o } = company(http); try { return { url: await plugin.manage(o, { customer: a.customer_ref, back: appUrl }) }; } catch (e) { return fail('billing', `The payment page did not open: ${e.message}`, 409); } }
/** Pay for the number of shops the business has now. The owner agrees to the new price first. */
export async function resizePlan({ db, shop, org, user, http }, b) { await Guard.password(db, user, b.password); const now = await myPlan({ db }), a = await accountOf(db, org); if (!a?.paid_ref || !now.paying) fail('missing', 'There is no payment set up yet', 404); if (b.shops !== now.shops) fail('changed', 'The number of shops has changed. Look again.', 409); const { plugin, o } = company(http); try { await plugin.resize(o, { ref: a.paid_ref, shops: now.shops }); await settle(db, await plugin.read(o, a.paid_ref)); } catch (e) { fail('billing', `The plan did not change: ${e.message}`, 409); } await audit(db, shop.id, user.id, 'plan_resized', String(now.shops)); return { ok: true }; }

/** Write down how a subscription stands. Safe to do twice, and in any order, because it is always the latest truth. */
async function settle(db, s) {
  if (!s?.org) return; const plan = C.list.find(p => p.key === s.plan), today = new Date().toISOString().slice(0, 10), was = await accountOf(db, s.org); if (was?.paid_ref && was.paid_ref !== s.ref && s.standing === 'leaving') return; // an old one ending does not touch the new one
  await db.desk(() => db.run(`INSERT INTO support_accounts AS a (org_id,plan,plan_key,pence,standing,renews_on,customer_ref,paid_ref,paid_state,shops_paid,ends_on,late_since) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id) DO UPDATE SET plan=EXCLUDED.plan,plan_key=EXCLUDED.plan_key,pence=EXCLUDED.pence,standing=EXCLUDED.standing,renews_on=EXCLUDED.renews_on,customer_ref=EXCLUDED.customer_ref,paid_ref=EXCLUDED.paid_ref,paid_state=EXCLUDED.paid_state,shops_paid=EXCLUDED.shops_paid,ends_on=EXCLUDED.ends_on,late_since=CASE WHEN EXCLUDED.standing='late' THEN coalesce(a.late_since,EXCLUDED.late_since) END,changed_at=now()`, s.org, plan?.name ?? 'Plan', plan?.key ?? null, s.pence, s.standing, s.renewsOn, s.customer, s.ref, s.state, s.shops, s.endsOn, s.standing === 'late' ? today : null)); if (was?.standing !== s.standing) await tellOwners(db, s, was?.standing);
}
/** Tell the owners when something about paying changed. */
async function tellOwners(db, s, before) {
  const words = { paying: [before === 'late' ? 'Thank you, your payment went through' : 'Your plan has started', `${gbp(s.pence)} a month ${C.vat}. The next payment is on ${s.renewsOn ? niceDay(s.renewsOn) : 'the same day next month'}.`], late: ['Your Stokzo payment did not go through', `Your tills keep working. Please check your card or bank in Stokzo, under Plan, within ${C.graceDays} days.`], leaving: ['Your Stokzo plan has ended', 'Your records are kept for 90 days. You can download them, or start again, at any time before then.'] }[s.standing]; if (!words) return;
  const shop = (await db.all('SELECT * FROM all_shops()')).find(x => x.org_id === s.org); if (!shop) return; await db.as({ org: s.org, shop: shop.id }, async () => { const row = await db.get('SELECT * FROM shops WHERE id=?', shop.id), key = `plan:${s.ref}:${s.standing}:${new Date().toISOString().slice(0, 10)}:${before ?? 'new'}`; await tellPhones({ db, shop: row }, 'bill', { title: words[0], body: words[1], view: 'plan' }, key); for (const o of await db.all(`SELECT id,email_enc FROM people WHERE role='owner' AND active=1 AND email_enc IS NOT NULL`)) await queueEmail(db, shop.id, addressOf(db, o), words[0], words[1], `${key}:${o.id}`, { pic: 'receipt', shop: row.name, title: words[0], lead: words[1], button: 'Open Stokzo' }); });
}
/** A message from the payment company. It is checked, then the truth is asked for again. */
export async function planEvent(db, raw, header, http) { const { plugin, o } = company(http); let ref; try { ref = plugin.event(o, raw, header); } catch { fail('missing', 'Not found', 404); } if (ref) await settle(db, await plugin.read(o, ref)); return { ok: true }; }
